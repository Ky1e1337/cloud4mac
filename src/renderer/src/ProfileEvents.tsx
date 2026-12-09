import { t } from '../../shared/ui-language'
import { useEffect, useState } from 'react'
import { LoaderCircle, MessageCircle, Music2, ThumbsUp } from 'lucide-react'
import { UserAvatar } from './design/UserAvatar'

/** One entry from /api/event/get/<uid>, flattened to what a card needs. */
interface ProfileEvent {
  id: string
  kind: number
  time: number
  nickname: string
  avatar: string
  text: string
  songId: string
  songName: string
  songArtist: string
  cover: string
  pictures: string[]
  comments: number
  likes: number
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
  const song = payload?.song ?? raw?.song ?? null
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
    kind: Number(raw?.type) || 0,
    time: Number(raw?.eventTime) || 0,
    nickname: String(raw?.user?.nickname || ''),
    avatar: String(raw?.user?.avatarUrl || ''),
    text: String(payload?.msg || payload?.title || '').trim(),
    songId: String(song?.id ?? ''),
    songName: String(song?.name || ''),
    songArtist: String(song?.artists?.[0]?.name || song?.artist || ''),
    cover: String(song?.album?.picUrl || song?.album?.blurPicUrl || ''),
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
  if (diff < hour) return t('profile.minutesAgo', { count: Math.max(1, Math.floor(diff / minute)) })
  if (diff < day) return t('profile.hoursAgo', { count: Math.floor(diff / hour) })
  if (diff < 30 * day) return t('profile.daysAgo', { count: Math.floor(diff / day) })
  return new Date(ms).toLocaleDateString()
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
            {item.songName && (
              <div className="profile-event-song">
                {item.cover ? <img src={item.cover} alt="" loading="lazy" /> : <Music2 size={16} />}
                <div>
                  <strong>{item.songName}</strong>
                  {item.songArtist && <small>{item.songArtist}</small>}
                </div>
              </div>
            )}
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
