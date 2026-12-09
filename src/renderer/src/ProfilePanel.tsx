import { useEffect, useRef, useState } from 'react'
import { t } from '../../shared/ui-language'
import { CalendarDays, Disc3, Flame, Heart, Mic2, Radio, UserPlus, Users } from 'lucide-react'
import { UserAvatar } from './design/UserAvatar'
import { ProfileEvents } from './ProfileEvents'
import type { Song } from '../../shared/types'

async function api(method: string, args?: Record<string, unknown>) {
  const reply = await window.together.call({ method: method as never, args })
  if (!reply.ok) throw new Error(reply.error || 'request failed')
  return reply.data
}

interface Profile {
  uid: string
  nickname: string
  avatarUrl: string
  backgroundUrl: string
  signature: string
  level: number
  follows: number
  followeds: number
  listenSongs: number
  playlistCount: number
  eventCount: number
  createTime: number
  vipType: number
  city?: string
  province?: number
  /** e.g. 网易音乐人 — comes from profile.mainAuthType on verified artists. */
  artistRole?: string
  artistTags?: string[]
  artistIcon?: string
}

interface RecordEntry {
  song: Song
  playCount: number
  score: number
}

function pickProfile(body: any): Profile | null {
  const p = body?.profile ?? body?.body?.profile
  if (!p) return null
  return {
    uid: String(p.userId ?? ''),
    nickname: String(p.nickname ?? ''),
    avatarUrl: String(p.avatarUrl ?? ''),
    backgroundUrl: String(p.backgroundUrl ?? ''),
    signature: String(p.signature ?? ''),
    level: Number(body?.level ?? p.level ?? 0) || 0,
    follows: Number(p.follows ?? 0) || 0,
    followeds: Number(p.followeds ?? 0) || 0,
    listenSongs: Number(body?.listenSongs ?? 0) || 0,
    playlistCount: Number(p.playlistCount ?? 0) || 0,
    eventCount: Number(p.eventCount ?? 0) || 0,
    createTime: Number(p.createTime ?? 0) || 0,
    vipType: Number(p.vipType ?? 0) || 0,
    city: p.city ? String(p.city) : undefined,
    province: p.province ? Number(p.province) : undefined,
    artistRole: pickArtistRole(body, p),
    artistTags: Array.isArray(p.mainAuthType?.tags)
      ? p.mainAuthType.tags.filter((t: unknown): t is string => typeof t === 'string')
      : pickArtistTagsFromIdentify(body),
    artistIcon:
      typeof body?.identify?.imageUrl === 'string'
        ? body.identify.imageUrl
        : p.avatarDetail?.identityIconUrl ?? undefined,
  }
}

/**
 * Verified artists carry mainAuthType (e.g. 网易音乐人) or fall back to the
 * identify block, which is a single "A、B、C" description string.
 */
function pickArtistRole(body: any, profile: any): string | undefined {
  const desc = profile?.mainAuthType?.desc
  if (typeof desc === 'string' && desc) return desc
  const imageDesc = body?.identify?.imageDesc
  if (typeof imageDesc === 'string' && imageDesc) return imageDesc.split(/[、,]/)[0].trim()
  return undefined
}

function pickArtistTagsFromIdentify(body: any): string[] | undefined {
  const imageDesc = body?.identify?.imageDesc
  if (typeof imageDesc !== 'string' || !imageDesc) return undefined
  const parts = imageDesc.split(/[、,]/).map((t) => t.trim()).filter(Boolean)
  return parts.length > 1 ? parts.slice(1) : undefined
}

/**
 * The play-record endpoint answers under a different key per range:
 * `allData` for all time, `weekData` for the last week. Reading only `allData`
 * made the weekly tab look empty even when the account had plays.
 */
function pickRecords(body: any): RecordEntry[] {
  const root = body?.body ?? body
  const rows = [root?.allData, root?.weekData].find(Array.isArray) ?? []
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row: any) => {
    const s = row?.song
    if (!s?.id) return []
    return [
      {
        song: {
          id: String(s.id),
          name: String(s.name ?? ''),
          artist: Array.isArray(s.ar) ? s.ar.map((a: any) => a.name).join(' / ') : '',
          artists: Array.isArray(s.ar)
            ? s.ar.map((a: any) => ({ id: String(a.id ?? ''), name: String(a.name ?? '') }))
            : undefined,
          album: String(s.al?.name ?? ''),
          albumId: s.al?.id != null ? String(s.al.id) : undefined,
          cover: String(s.al?.picUrl ?? ''),
          duration: Number(s.dt ?? 0) || 0,
        },
        playCount: Number(row?.playCount ?? 0) || 0,
        score: Number(row?.score ?? 0) || 0,
      },
    ]
  })
}

function clock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function joinYear(ms: number) {
  if (!ms) return ''
  return String(new Date(ms).getFullYear())
}

export function ProfilePanel({
  uid,
  onPlay,
  openPlaylists,
}: {
  uid: string
  onPlay(song: Song, ids?: string[]): void
  openPlaylists(): void
}) {
  const [profile, setProfile] = useState<Profile | null>(null)
  const [records, setRecords] = useState<RecordEntry[]>([])
  const [range, setRange] = useState<'week' | 'all'>('all')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    setLoading(true)
    setError('')
    void (async () => {
      try {
        const [detail, record] = await Promise.all([
          api('userDetail', { uid }),
          api('userRecord', { uid, type: range === 'week' ? '1' : '0' }).catch(() => null),
        ])
        if (!alive.current) return
        const parsed = pickProfile(detail)
        if (!parsed) throw new Error(t('profile.couldntLoadProfile'))
        setProfile(parsed)
        setRecords(record ? pickRecords(record) : [])
      } catch (e: any) {
        if (alive.current) setError(e?.message || t('profile.couldntLoadProfile'))
      } finally {
        if (alive.current) setLoading(false)
      }
    })()
  }, [uid, range])

  if (loading && !profile)
    return (
      <div className="profile-panel profile-loading" role="status">
        <span className="profile-spinner" aria-hidden="true" />
        {t('profile.loading')}
      </div>
    )

  if (error && !profile)
    return (
      <div className="profile-panel profile-error" role="alert">
        <strong>{t('profile.couldntLoadProfile')}</strong>
        <p>{error}</p>
      </div>
    )

  if (!profile) return null

  const ids = records.map((r) => r.song.id)
  const top = records.slice(0, 5)
  const rest = records.slice(5)

  return (
    <div className="profile-panel">
      <header className="profile-hero">
        {profile.backgroundUrl && (
          <img className="profile-hero-image" src={profile.backgroundUrl} alt="" aria-hidden="true" />
        )}
        <div className="profile-hero-veil" aria-hidden="true" />

        <div className="profile-identity">
          <UserAvatar name={profile.nickname} src={profile.avatarUrl} className="profile-avatar" />

          <div className="profile-copy">
            <div className="profile-name-row">
              <h1>{profile.nickname}</h1>
              {profile.artistRole ? (
                <span className="profile-artist" title={profile.artistTags?.join(' · ')}>
                  {profile.artistIcon && (
                    <img src={profile.artistIcon} alt="" aria-hidden="true" />
                  )}
                  {profile.artistRole}
                </span>
              ) : (
                // Every account has a standing: say plainly that this one is
                // ordinary rather than leaving the slot empty and ambiguous.
                <span className="profile-role-plain">{t('profile.regularUser')}</span>
              )}
              {profile.vipType > 0 && <span className="profile-vip">VIP</span>}
              {profile.level > 0 && <span className="profile-level">Lv.{profile.level}</span>}
            </div>

            {profile.artistTags && profile.artistTags.length > 0 && (
              <ul className="profile-artist-tags" aria-label={t('profile.artistRoles')}>
                {profile.artistTags.map((tag) => (
                  <li key={tag}>{tag}</li>
                ))}
              </ul>
            )}

            {profile.signature && <p className="profile-signature">{profile.signature}</p>}

            <ul className="profile-stats">
              <li>
                <UserPlus size={14} aria-hidden="true" />
                <strong>{profile.follows}</strong>
                <span>{t('profile.following')}</span>
              </li>
              <li>
                <Users size={14} aria-hidden="true" />
                <strong>{profile.followeds}</strong>
                <span>{t('profile.followers')}</span>
              </li>
              <li>
                <HeadphonesGlyph />
                <strong>{profile.listenSongs}</strong>
                <span>{t('profile.tracksPlayed')}</span>
              </li>
              <li>
                <Disc3 size={14} aria-hidden="true" />
                <strong>{profile.playlistCount}</strong>
                <span>{t('profile.playlists')}</span>
              </li>
              {profile.createTime > 0 && (
                <li>
                  <CalendarDays size={14} aria-hidden="true" />
                  <span>{t('profile.joinedIn', { year: joinYear(profile.createTime) })}</span>
                </li>
              )}
            </ul>
          </div>
        </div>
      </header>

      <section className="profile-section">
        <div className="profile-section-head">
          <h2>
            <Flame size={16} aria-hidden="true" />
            {t('profile.listeningRank')}
          </h2>
          <div className="profile-range" role="group" aria-label={t('profile.range')}>
            <button
              type="button"
              aria-pressed={range === 'week'}
              onClick={() => setRange('week')}
            >
              {t('profile.thisWeek')}
            </button>
            <button
              type="button"
              aria-pressed={range === 'all'}
              onClick={() => setRange('all')}
            >
              {t('profile.allTime')}
            </button>
          </div>
        </div>

        {records.length === 0 ? (
          <div className="profile-empty">
            <Radio size={22} aria-hidden="true" />
            <span>{range === 'week' ? t('profile.noWeeklyPlays') : t('profile.noPlays')}</span>
          </div>
        ) : (
          <>
            <ol className="profile-rank top">
              {top.map((entry, i) => (
                <li key={`${entry.song.id}-${i}`}>
                  <button
                    type="button"
                    className="profile-rank-row"
                    onDoubleClick={() => onPlay(entry.song, ids)}
                    onClick={() => onPlay(entry.song, ids)}
                    title={t('profile.playTrack', { name: entry.song.name })}
                  >
                    <span className="profile-rank-index">{String(i + 1).padStart(2, '0')}</span>
                    {entry.song.cover ? (
                      <img src={entry.song.cover} alt="" loading="lazy" />
                    ) : (
                      <span className="profile-rank-art">
                        <Disc3 size={16} aria-hidden="true" />
                      </span>
                    )}
                    <span className="profile-rank-copy">
                      <strong>{entry.song.name}</strong>
                      <small>{entry.song.artist}</small>
                    </span>
                    <span className="profile-rank-plays">
                      {t('profile.playTimes', { count: entry.playCount })}
                    </span>
                    <span className="profile-rank-duration">{clock(entry.song.duration)}</span>
                  </button>
                </li>
              ))}
            </ol>

            {rest.length > 0 && (
              <details className="profile-more">
                <summary>{t('profile.showAll', { count: records.length })}</summary>
                <ol className="profile-rank" start={6}>
                  {rest.map((entry, i) => (
                    <li key={`${entry.song.id}-${i}`}>
                      <button
                        type="button"
                        className="profile-rank-row"
                        onClick={() => onPlay(entry.song, ids)}
                        title={t('profile.playTrack', { name: entry.song.name })}
                      >
                        <span className="profile-rank-index">{String(i + 6).padStart(2, '0')}</span>
                        {entry.song.cover ? (
                          <img src={entry.song.cover} alt="" loading="lazy" />
                        ) : (
                          <span className="profile-rank-art">
                            <Disc3 size={16} aria-hidden="true" />
                          </span>
                        )}
                        <span className="profile-rank-copy">
                          <strong>{entry.song.name}</strong>
                          <small>{entry.song.artist}</small>
                        </span>
                        <span className="profile-rank-plays">
                          {t('profile.playTimes', { count: entry.playCount })}
                        </span>
                        <span className="profile-rank-duration">{clock(entry.song.duration)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              </details>
            )}
          </>
        )}
      </section>

      <section className="profile-section">
        <div className="profile-section-head">
          <h2>
            <Radio size={16} aria-hidden="true" />
            {t('profile.activity')}
          </h2>
        </div>
        <ProfileEvents uid={profile.uid} />
      </section>

      <section className="profile-section">
        <div className="profile-section-head">
          <h2>
            <Heart size={16} aria-hidden="true" />
            {t('profile.myMusic')}
          </h2>
        </div>
        <div className="profile-shortcuts">
          <button type="button" className="profile-shortcut" onClick={openPlaylists}>
            <Disc3 size={18} aria-hidden="true" />
            <span>{t('profile.browsePlaylists')}</span>
          </button>
          <button type="button" className="profile-shortcut" onClick={() => setRange('all')}>
            <Mic2 size={18} aria-hidden="true" />
            <span>{t('profile.allTimeRank')}</span>
          </button>
        </div>
      </section>
    </div>
  )
}

function HeadphonesGlyph() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" strokeLinecap="round" />
      <rect x="2" y="14" width="5" height="7" rx="2" />
      <rect x="17" y="14" width="5" height="7" rx="2" />
    </svg>
  )
}
