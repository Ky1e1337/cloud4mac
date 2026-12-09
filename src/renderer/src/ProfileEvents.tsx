import { t } from '../../shared/ui-language'
import { useEffect, useState } from 'react'
import { Disc3, LoaderCircle, MessageCircle, Mic2, Music2, Play, ThumbsUp } from 'lucide-react'
import { UserAvatar } from './design/UserAvatar'

/** A song, radio programme, album, MV or live show attached to a post. */
interface EventResource {
  kind: 'song' | 'program' | 'album' | 'mv' | 'show'
  id: string
  title: string
  subtitle: string
  cover: string
  /** Where clicking it goes; empty when there is no sensible destination. */
  href: string
}

/** One entry from /api/event/get/<uid>, flattened to what a card needs. */
interface ProfileEvent {
  id: string
  kind: number
  time: number
  nickname: string
  avatar: string
  text: string
  resource: EventResource | null
  pictures: string[]
  comments: number
  likes: number
}

/**
 * Event types the feed actually returns, with the field each one carries.
 * They are stable across accounts; anything unknown still renders as a plain
 * text post rather than disappearing.
 */
const RESOURCE_FIELDS = {
  17: 'program',
  18: 'song',
  19: 'album',
  21: 'mv',
  38: 'show',
} as const

function readResource(kind: number, payload: any): EventResource | null {
  const field = RESOURCE_FIELDS[kind as keyof typeof RESOURCE_FIELDS]
  const raw = field ? payload?.[field] : null
  if (!raw) return null

  // A programme publishes its song under mainSong; the programme itself is the
  // thing worth showing, but either name will do for the title.
  if (kind === 17) {
    const name = String(raw.name || raw.mainSong?.name || '')
    if (!name) return null
    return {
      kind: 'program',
      id: String(raw.id ?? ''),
      title: name,
      subtitle: String(raw.dj?.nickname || raw.mainSong?.artists?.[0]?.name || t('profile.radioProgram')),
      cover: String(raw.coverUrl || raw.cover || ''),
      href: raw.id ? `https://music.163.com/#/program?id=${raw.id}` : '',
    }
  }

  if (kind === 18) {
    const name = String(raw.name || '')
    if (!name) return null
    return {
      kind: 'song',
      id: String(raw.id ?? ''),
      title: name,
      subtitle: String(raw.artists?.[0]?.name || raw.artist || ''),
      cover: String(raw.album?.picUrl || raw.album?.blurPicUrl || ''),
      href: raw.id ? `https://music.163.com/#/song?id=${raw.id}` : '',
    }
  }

  if (kind === 19) {
    const name = String(raw.name || '')
    if (!name) return null
    return {
      kind: 'album',
      id: String(raw.id ?? ''),
      title: name,
      subtitle: String(raw.artist?.name || ''),
      cover: String(raw.picUrl || raw.blurPicUrl || ''),
      href: raw.id ? `https://music.163.com/#/album?id=${raw.id}` : '',
    }
  }

  if (kind === 21) {
    const name = String(raw.name || '')
    if (!name) return null
    return {
      kind: 'mv',
      id: String(raw.id ?? ''),
      title: name,
      subtitle: String(raw.artistName || raw.artist?.name || ''),
      cover: String(raw.imgurl || raw.cover || ''),
      href: raw.id ? `https://music.163.com/#/mv?id=${raw.id}` : '',
    }
  }

  // A show is a concert listing, not a playable item.
  const title = String(raw.title || raw.name || '')
  if (!title) return null
  return {
    kind: 'show',
    id: String(raw.id ?? ''),
    title,
    subtitle: Array.isArray(raw.time) && raw.time[0]
      ? new Date(Number(raw.time[0])).toLocaleDateString()
      : t('profile.liveShow'),
    cover: String(raw.cover || ''),
    href: String(raw.url || ''),
  }
}

/**
 * The activity feed.
 *
 * `json` arrives as a JSON *string* whose shape depends on the event type, so
 * only the fields that are reliably present get read. The request itself takes
 * `lasttime` as a string cursor and `limit` as a number — swapping those is
 * rejected before the call leaves the client.
 */
function parseEvent(raw: any): ProfileEvent | null {
  const id = String(raw?.id ?? '')
  if (!id) return null
  let payload: any = raw?.json
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      payload = null
    }
  }
  const kind = Number(raw?.type) || 0
  const pictures: string[] = []
  for (const pic of Array.isArray(raw?.pics) ? raw.pics : []) {
    const url = String(pic?.url || pic?.originUrl || '')
    if (url) pictures.push(url)
  }
  for (const pic of Array.isArray(payload?.pics) ? payload.pics : []) {
    const url = String(pic?.url || pic?.originUrl || '')
    if (url && !pictures.includes(url)) pictures.push(url)
  }
  return {
    id,
    kind,
    time: Number(raw?.eventTime) || 0,
    nickname: String(raw?.user?.nickname || ''),
    avatar: String(raw?.user?.avatarUrl || ''),
    // A post whose text is only a placeholder tag reads better with the tag
    // stripped; the resource card below says what it is.
    text: String(payload?.msg || '').trim(),
    resource: readResource(kind, payload),
    pictures,
    comments: Number(raw?.info?.commentCount) || 0,
    likes: Number(raw?.info?.likedCount) || 0,
  }
}

function relativeTime(ms: number): string {
  if (!ms) return ''
  const diff = Date.now() - ms
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  // A future stamp would otherwise read "just now" forever.
  if (diff < 0) return new Date(ms).toLocaleDateString()
  if (diff < hour) return t('profile.minutesAgo', { count: Math.max(1, Math.floor(diff / minute)) })
  if (diff < day) return t('profile.hoursAgo', { count: Math.floor(diff / hour) })
  if (diff < 30 * day) return t('profile.daysAgo', { count: Math.floor(diff / day) })
  return new Date(ms).toLocaleDateString()
}

function ResourceIcon({ kind }: { kind: EventResource['kind'] }) {
  if (kind === 'program') return <Mic2 size={16} aria-hidden="true" />
  if (kind === 'album') return <Disc3 size={16} aria-hidden="true" />
  if (kind === 'mv' || kind === 'show') return <Play size={16} aria-hidden="true" />
  return <Music2 size={16} aria-hidden="true" />
}

function ResourceCard({ resource }: { resource: EventResource }) {
  const inner = (
    <>
      {resource.cover ? (
        <img src={resource.cover} alt="" loading="lazy" />
      ) : (
        <span className="profile-event-res-icon">
          <ResourceIcon kind={resource.kind} />
        </span>
      )}
      <div>
        <strong>{resource.title}</strong>
        {resource.subtitle && <small>{resource.subtitle}</small>}
      </div>
    </>
  )
  // Only music.163.com links are opened, by the same checked handler chat uses.
  if (!resource.href)
    return <div className="profile-event-res">{inner}</div>
  return (
    <button
      type="button"
      className="profile-event-res"
      title={resource.title}
      onClick={() => void window.together.openMessageLink(resource.href).catch(() => {})}
    >
      {inner}
    </button>
  )
}

export function ProfileEvents({ uid }: { uid: string }) {
  const [events, setEvents] = useState<ProfileEvent[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    setEvents(null)
    setError('')
    void (async () => {
      try {
        const body = await window.together.call({
          method: 'userEvents',
          args: { uid, lasttime: '-1', limit: 20 },
        })
        if (!live) return
        if (!body.ok) throw new Error(body.error || t('profile.couldntLoadActivity'))
        const rows = body.data?.events
        setEvents(
          (Array.isArray(rows) ? rows : [])
            .map(parseEvent)
            .filter((item): item is ProfileEvent => item !== null),
        )
      } catch (e: any) {
        if (live) setError(String(e?.message || t('profile.couldntLoadActivity')))
      }
    })()
    return () => {
      live = false
    }
  }, [uid])

  if (error)
    return (
      <div className="profile-empty">
        <strong>{t('profile.couldntLoadActivity')}</strong>
        <p>{error}</p>
      </div>
    )
  if (!events)
    return (
      <div className="profile-empty">
        <LoaderCircle size={20} className="spin" />
        <strong>{t('profile.loadingActivity')}</strong>
      </div>
    )
  if (!events.length)
    return (
      <div className="profile-empty">
        <Music2 size={22} aria-hidden="true" />
        <strong>{t('profile.noActivityYet')}</strong>
      </div>
    )

  return (
    <ol className="profile-events">
      {events.map((item) => (
        <li key={item.id} className="profile-event">
          <UserAvatar name={item.nickname} src={item.avatar} className="profile-event-avatar" />
          <div className="profile-event-body">
            <div className="profile-event-head">
              <strong>{item.nickname}</strong>
              <small>{relativeTime(item.time)}</small>
            </div>
            {item.text && <p className="profile-event-text">{item.text}</p>}
            {item.resource && <ResourceCard resource={item.resource} />}
            {item.pictures.length > 0 && (
              <div className="profile-event-pics">
                {item.pictures.slice(0, 4).map((src, index) => (
                  <img key={`${item.id}-${index}`} src={src} alt="" loading="lazy" />
                ))}
              </div>
            )}
            <div className="profile-event-meta">
              <span>
                <ThumbsUp size={12} aria-hidden="true" />
                {item.likes}
              </span>
              <span>
                <MessageCircle size={12} aria-hidden="true" />
                {item.comments}
              </span>
            </div>
          </div>
        </li>
      ))}
    </ol>
  )
}
