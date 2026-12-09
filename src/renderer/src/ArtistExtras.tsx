import { t } from '../../shared/ui-language'
import { useEffect, useRef, useState } from 'react'
import { Disc3, Film, LoaderCircle, Play, Users } from 'lucide-react'
import type { Album } from '../../shared/types'
import { CollectionArtwork } from './MusicBrowser'
import { ProfileEvents } from './ProfileEvents'

export type ArtistTab = 'songs' | 'albums' | 'mv' | 'video' | 'similar' | 'events'

/** One video entry, flattened from the mlog shape the server returns. */
interface ArtistVideo {
  id: string
  title: string
  cover: string
  published: number
  author: string
}

/** One music video from /api/artist/mvs. */
interface ArtistMv {
  id: string
  name: string
  cover: string
  artist: string
  playCount: number
}

/** A neighbour artist, enough to draw a card. */
interface SimilarArtist {
  id: string
  name: string
  avatar: string
}

type Call = (method: any, args?: Record<string, unknown>) => Promise<any>

/**
 * The extras an artist page has beyond its track list.
 *
 * Albums, videos and similar artists each come from a different endpoint, so
 * the tab bar is owned here and only the chosen section is fetched. A failed
 * section stays failed for its artist only — switching tabs keeps whatever
 * already loaded, and leaving the page throws it away.
 */
export function ArtistExtras({
  artistId,
  artistName,
  api,
  tab,
  onTab,
  onSource,
  onArtist,
}: {
  artistId: string
  artistName: string
  api: Call
  tab: ArtistTab
  onTab(tab: ArtistTab): void
  onSource(source: { key: string; title: string; cover?: string; byline?: string; albumId: string }): void
  onArtist(id: string, name: string): void
}) {
  const [albums, setAlbums] = useState<Album[] | null>(null)
  const [albumError, setAlbumError] = useState('')
  const [videos, setVideos] = useState<ArtistVideo[] | null>(null)
  const [videoError, setVideoError] = useState('')
  const [similar, setSimilar] = useState<SimilarArtist[] | null>(null)
  const [similarError, setSimilarError] = useState('')
  // An artist's posts live under their *user* id, which the head-info endpoint
  // does not return; it has to be resolved through the artist search first.
  const [accountId, setAccountId] = useState<string | null>(null)
  const [accountError, setAccountError] = useState('')
  const [mvs, setMvs] = useState<ArtistMv[] | null>(null)
  const [mvError, setMvError] = useState('')
  // `api` is a plain function recreated on every render, so using it as an
  // effect dependency would cancel each in-flight request on the next render
  // and the section would spin forever. Hold the latest one in a ref instead.
  const apiRef = useRef(api)
  apiRef.current = api

  // Only the visible tab is worth a round trip.
  useEffect(() => {
    if (tab !== 'albums' || albums || albumError || !artistId) return
    let live = true
    apiRef.current('artistAlbums', { id: artistId, offset: 0 })
      .then((body: any) => {
        if (!live) return
        const rows = body?.hotAlbums ?? body?.data?.hotAlbums ?? body?.albums ?? []
        setAlbums(
          (Array.isArray(rows) ? rows : []).map((row: any) => ({
            id: String(row.id),
            name: String(row.name || ''),
            cover: String(row.picUrl || row.blurPicUrl || ''),
            artist: String(
              (Array.isArray(row.artists) ? row.artists.map((a: any) => a?.name).filter(Boolean).join(' / ') : '') ||
                '',
            ),
            count: Number(row.size) || 0,
          })),
        )
      })
      .catch((e: any) => {
        if (live) setAlbumError(String(e?.message || t('musicBrowser.couldntLoadThisSection')))
      })
    return () => {
      live = false
    }
  }, [tab, artistId, albums, albumError])

  useEffect(() => {
    if (tab !== 'video' || videos || videoError || !artistId) return
    let live = true
    apiRef.current('artistVideo', { id: artistId, cursor: '0' })
      .then((body: any) => {
        if (!live) return
        const rows = body?.data?.records ?? body?.records ?? []
        setVideos(
          (Array.isArray(rows) ? rows : []).flatMap((row: any) => {
            const base = row?.resource?.mlogBaseData ?? row?.mlogBaseData ?? row
            const id = String(base?.id ?? row?.id ?? '')
            const title = String(base?.text || base?.title || '')
            if (!id || !title) return []
            return [
              {
                id,
                title,
                cover: String(base?.coverUrl || base?.cover || ''),
                published: Number(base?.pubTime) || 0,
                author: String(base?.nickname || ''),
              },
            ]
          }),
        )
      })
      .catch((e: any) => {
        if (live) setVideoError(String(e?.message || t('musicBrowser.couldntLoadThisSection')))
      })
    return () => {
      live = false
    }
  }, [tab, artistId, videos, videoError])

  useEffect(() => {
    if (tab !== 'similar' || similar || similarError || !artistId) return
    let live = true
    apiRef.current('artistSimilar', { id: artistId })
      .then((body: any) => {
        if (!live) return
        const rows = body?.artists ?? body?.data?.artists ?? []
        setSimilar(
          (Array.isArray(rows) ? rows : []).flatMap((row: any) => {
            const id = String(row?.id ?? '')
            const name = String(row?.name || '')
            if (!id || !name) return []
            return [{ id, name, avatar: String(row?.picUrl || row?.img1v1Url || '') }]
          }),
        )
      })
      .catch((e: any) => {
        if (live) setSimilarError(String(e?.message || t('musicBrowser.couldntLoadThisSection')))
      })
    return () => {
      live = false
    }
  }, [tab, artistId, similar, similarError])

  useEffect(() => {
    if (tab !== 'mv' || mvs || mvError || !artistId) return
    let live = true
    apiRef.current('artistMvs', { id: artistId, offset: 0 })
      .then((body: any) => {
        if (!live) return
        const rows = body?.mvs ?? body?.data?.mvs ?? []
        setMvs(
          (Array.isArray(rows) ? rows : []).flatMap((row: any) => {
            const id = String(row?.id ?? '')
            const name = String(row?.name || '')
            if (!id || !name) return []
            return [
              {
                id,
                name,
                cover: String(row?.imgurl || row?.cover || row?.imgurl16v9 || ''),
                artist: String(row?.artistName || row?.artist?.name || ''),
                playCount: Number(row?.playCount) || 0,
              },
            ]
          }),
        )
      })
      .catch((e: any) => {
        if (live) setMvError(String(e?.message || t('musicBrowser.couldntLoadThisSection')))
      })
    return () => {
      live = false
    }
  }, [tab, artistId, mvs, mvError])

  useEffect(() => {
    if (tab !== 'events' || accountId !== null || accountError || !artistId) return
    let live = true
    apiRef.current('artistAccount', { id: artistId, name: artistName })
      .then((body: any) => {
        if (!live) return
        const id = String(body?.accountId || '')
        setAccountId(id)
        if (!id) setAccountError(t('musicBrowser.artistHasNoAccount'))
      })
      .catch((e: any) => {
        if (live) setAccountError(String(e?.message || t('musicBrowser.couldntLoadThisSection')))
      })
    return () => {
      live = false
    }
  }, [tab, artistId, artistName, accountId, accountError])

  const tabs: { id: ArtistTab; label: string }[] = [
    { id: 'songs', label: t('musicBrowser.tabSongs') },
    { id: 'albums', label: t('musicBrowser.tabAlbums') },
    { id: 'mv', label: t('musicBrowser.tabMv') },
    { id: 'video', label: t('musicBrowser.tabVideos') },
    { id: 'similar', label: t('musicBrowser.tabSimilar') },
    { id: 'events', label: t('musicBrowser.tabEvents') },
  ]

  return (
    <>
      <div className="artist-tabs" role="tablist">
        {tabs.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            className={'artist-tab' + (tab === entry.id ? ' active' : '')}
            onClick={() => onTab(entry.id)}
          >
            {entry.label}
          </button>
        ))}
      </div>
      {tab === 'albums' &&
        (albumError ? (
          <div className="alert error" role="alert">
            {albumError}
            <button onClick={() => setAlbumError('')}>{t('common.retry')}</button>
          </div>
        ) : !albums ? (
          <Loading label={t('musicBrowser.loadingAlbums')} />
        ) : albums.length ? (
          <div className="playlist-grid album-grid">
            {albums.map((album) => (
              <button
                key={'album:' + album.id}
                className="playlist-card"
                title={t('common.openAlbum', { album: album.name })}
                onClick={() =>
                  onSource({
                    key: 'album:' + album.id,
                    title: album.name,
                    cover: album.cover,
                    byline: album.artist,
                    albumId: album.id,
                  })
                }
              >
                <CollectionArtwork album src={album.cover} />
                <strong>{album.name}</strong>
                <small>
                  {[
                    album.artist,
                    album.count ? t('music.trackCount', { count: album.count }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <Empty icon={<Disc3 size={24} />} label={t('musicBrowser.noAlbumsForThisArtist')} />
        ))}
      {tab === 'mv' &&
        (mvError ? (
          <div className="alert error" role="alert">
            {mvError}
            <button onClick={() => setMvError('')}>{t('common.retry')}</button>
          </div>
        ) : !mvs ? (
          <Loading label={t('musicBrowser.loadingMvs')} />
        ) : mvs.length ? (
          <div className="playlist-grid video-grid">
            {mvs.map((mv) => (
              <button
                key={'mv:' + mv.id}
                type="button"
                className="playlist-card video-card"
                title={mv.name}
                onClick={() =>
                  void window.together
                    .openMessageLink('https://music.163.com/#/mv?id=' + mv.id)
                    .catch(() => {})
                }
              >
                <CollectionArtwork src={mv.cover} />
                <strong>{mv.name}</strong>
                <small>
                  {[
                    mv.artist,
                    mv.playCount ? t('musicBrowser.playCount', { count: mv.playCount }) : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <Empty icon={<Play size={24} />} label={t('musicBrowser.noMvsForThisArtist')} />
        ))}
      {tab === 'video' &&
        (videoError ? (
          <div className="alert error" role="alert">
            {videoError}
            <button onClick={() => setVideoError('')}>{t('common.retry')}</button>
          </div>
        ) : !videos ? (
          <Loading label={t('musicBrowser.loadingVideos')} />
        ) : videos.length ? (
          <div className="playlist-grid video-grid">
            {videos.map((video) => (
              <button
                key={'video:' + video.id}
                type="button"
                className="playlist-card video-card"
                title={video.title}
                // The main process denies window.open, so an anchor would do
                // nothing; this goes through the same checked link handler as
                // links inside chat messages.
                onClick={() =>
                  void window.together
                    .openMessageLink('https://music.163.com/#/mv?id=' + video.id)
                    .catch(() => {})
                }
              >
                <CollectionArtwork src={video.cover} />
                <strong>{video.title}</strong>
                <small>
                  {video.published
                    ? new Date(video.published).toLocaleDateString()
                    : t('musicBrowser.video')}
                </small>
              </button>
            ))}
          </div>
        ) : (
          <Empty icon={<Film size={24} />} label={t('musicBrowser.noVideosForThisArtist')} />
        ))}
      {tab === 'similar' &&
        (similarError ? (
          <div className="alert error" role="alert">
            {similarError}
            <button onClick={() => setSimilarError('')}>{t('common.retry')}</button>
          </div>
        ) : !similar ? (
          <Loading label={t('musicBrowser.loadingSimilarArtists')} />
        ) : similar.length ? (
          <div className="playlist-grid artist-grid">
            {similar.map((artist) => (
              <button
                key={'similar:' + artist.id}
                className="playlist-card similar-artist-card"
                title={artist.name}
                onClick={() => onArtist(artist.id, artist.name)}
              >
                <span className="artist-avatar">
                  {artist.avatar ? (
                    <img src={artist.avatar} alt="" loading="lazy" />
                  ) : (
                    <Users size={28} aria-hidden="true" />
                  )}
                </span>
                <strong>{artist.name}</strong>
                <small>{t('common.artist')}</small>
              </button>
            ))}
          </div>
        ) : (
          <Empty icon={<Users size={24} />} label={t('musicBrowser.noSimilarArtists')} />
        ))}
      {tab === 'events' &&
        (accountError ? (
          <div className="alert error" role="alert">
            {accountError}
            <button onClick={() => setAccountError('')}>{t('common.retry')}</button>
          </div>
        ) : accountId ? (
          <ProfileEvents uid={accountId} />
        ) : (
          <Loading label={t('musicBrowser.loadingActivity')} />
        ))}
    </>
  )
}

function Loading({ label }: { label: string }) {
  return (
    <div className="loading">
      <LoaderCircle size={16} className="spin" />
      {label}
    </div>
  )
}

function Empty({ icon, label }: { icon: React.ReactNode; label: string }) {
  return (
    <div className="empty">
      {icon}
      <strong>{label}</strong>
    </div>
  )
}
