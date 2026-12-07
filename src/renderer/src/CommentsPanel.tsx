import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from '../../shared/ui-language'
import { Disc3, Flame, MessageCircle, Send, ThumbsUp, Trash2 } from 'lucide-react'
import { UserAvatar } from './design/UserAvatar'
import { MusicianNames } from './MusicianNames'
import type { Song } from '../../shared/types'

async function api(method: string, args?: Record<string, unknown>) {
  const reply = await window.together.call({ method: method as never, args })
  if (!reply.ok) throw new Error(reply.error || 'request failed')
  return reply.data
}

interface CommentUser {
  uid: string
  nickname: string
  avatar: string
  vip: boolean
  artistIcon?: string
}

interface Comment {
  id: string
  content: string
  liked: number
  time: number
  timeLabel: string
  user: CommentUser
  replyTo?: string
  replyContent?: string
}

const PAGE = 20

function clock(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

function pickUser(raw: any): CommentUser {
  return {
    uid: String(raw?.userId ?? ''),
    nickname: String(raw?.nickname ?? t('comments.anonymous')),
    avatar: String(raw?.avatarUrl ?? ''),
    vip: Number(raw?.vipType ?? 0) > 0,
    artistIcon:
      typeof raw?.avatarDetail?.identityIconUrl === 'string'
        ? raw.avatarDetail.identityIconUrl
        : undefined,
  }
}

function pickComment(raw: any): Comment | null {
  if (!raw || raw.commentId == null) return null
  const replied = Array.isArray(raw.beReplied) ? raw.beReplied[0] : null
  return {
    id: String(raw.commentId),
    content: String(raw.content ?? ''),
    liked: Number(raw.likedCount ?? 0) || 0,
    time: Number(raw.time ?? 0) || 0,
    timeLabel: formatWhen(Number(raw.time ?? 0)),
    user: pickUser(raw.user),
    replyTo: replied?.user?.nickname ? String(replied.user.nickname) : undefined,
    replyContent: typeof replied?.content === 'string' ? replied.content : undefined,
  }
}

function formatWhen(ms: number) {
  if (!ms) return ''
  const then = new Date(ms)
  const days = Math.floor((Date.now() - ms) / 86400000)
  if (days < 1) return t('comments.today')
  if (days < 2) return t('comments.yesterday')
  if (days < 30) return t('comments.daysAgo', { count: days })
  const sameYear = then.getFullYear() === new Date().getFullYear()
  const mm = String(then.getMonth() + 1).padStart(2, '0')
  const dd = String(then.getDate()).padStart(2, '0')
  return sameYear ? `${mm}-${dd}` : `${then.getFullYear()}-${mm}-${dd}`
}

function CommentRow({
  comment,
  onDelete,
  deleting,
}: {
  comment: Comment
  onDelete?: () => void
  deleting?: boolean
}) {
  return (
    <li className="comment-row">
      <UserAvatar
        name={comment.user.nickname}
        src={comment.user.avatar}
        className="comment-avatar"
      />
      <div className="comment-body">
        <div className="comment-head">
          <strong>{comment.user.nickname}</strong>
          {comment.user.artistIcon && (
            <img className="comment-artist" src={comment.user.artistIcon} alt="" aria-hidden="true" />
          )}
          {comment.user.vip && <span className="comment-vip">VIP</span>}
          {comment.timeLabel && <time>{comment.timeLabel}</time>}
        </div>
        <p className="comment-text">{comment.content}</p>
        {comment.replyTo && (
          <blockquote className="comment-quote">
            <b>@{comment.replyTo}</b>
            {comment.replyContent ? `：${comment.replyContent}` : ''}
          </blockquote>
        )}
      </div>
      <span className="comment-actions">
        <span className="comment-likes" aria-label={t('comments.likes', { count: comment.liked })}>
          <ThumbsUp size={12} aria-hidden="true" />
          {comment.liked > 0 ? comment.liked : ''}
        </span>
        {onDelete && (
          <button
            type="button"
            className="comment-delete"
            onClick={onDelete}
            disabled={deleting}
            aria-label={t('comments.delete')}
            title={t('comments.delete')}
          >
            <Trash2 size={12} aria-hidden="true" />
          </button>
        )}
      </span>
    </li>
  )
}

export function CommentsPanel({
  song,
  selfUid,
  onArtist,
}: {
  song: Song | null
  selfUid?: string
  onArtist?(id: string, name: string): void
}) {
  const [hot, setHot] = useState<Comment[]>([])
  const [list, setList] = useState<Comment[]>([])
  const [total, setTotal] = useState(0)
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const [deletingId, setDeletingId] = useState('')
  const songId = song?.id ?? ''
  const alive = useRef(true)
  const loadingRef = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // New track: drop everything and load the first page.
  useEffect(() => {
    if (!songId) return
    let cancelled = false
    setHot([])
    setList([])
    setOffset(0)
    setHasMore(false)
    setTotal(0)
    setError('')
    setLoading(true)
    loadingRef.current = true
    void (async () => {
      try {
        const body = await api('comments', { id: songId, limit: PAGE, offset: 0 })
        if (cancelled || !alive.current) return
        const hotRows = Array.isArray(body?.hotComments)
          ? body.hotComments.map(pickComment).filter(Boolean)
          : []
        const rows = Array.isArray(body?.comments)
          ? body.comments.map(pickComment).filter(Boolean)
          : []
        setHot(hotRows as Comment[])
        setList(rows as Comment[])
        setOffset(rows.length)
        setTotal(Number(body?.total ?? 0) || 0)
        setHasMore(body?.more === true || rows.length >= PAGE)
      } catch (e: any) {
        if (!cancelled && alive.current) setError(e?.message || t('comments.couldntLoad'))
      } finally {
        if (!cancelled && alive.current) {
          setLoading(false)
          loadingRef.current = false
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [songId])

  async function reload() {
    if (!songId) return
    try {
      const body = await api('comments', { id: songId, limit: PAGE, offset: 0 })
      if (!alive.current) return
      const hotRows = Array.isArray(body?.hotComments)
        ? (body.hotComments.map(pickComment).filter(Boolean) as Comment[])
        : []
      const rows = Array.isArray(body?.comments)
        ? (body.comments.map(pickComment).filter(Boolean) as Comment[])
        : []
      setHot(hotRows)
      setList(rows)
      setOffset(rows.length)
      setTotal(Number(body?.total ?? 0) || 0)
      setHasMore(body?.more === true || rows.length >= PAGE)
    } catch {
      /* Reloading after a write is best-effort; the write already succeeded. */
    }
  }

  async function submit() {
    const content = draft.trim()
    if (!content || !songId || sending) return
    setSending(true)
    setError('')
    setNotice('')
    try {
      await api('commentAdd', { id: songId, content, t: '1', type: '0' })
      if (!alive.current) return
      setDraft('')
      setNotice(t('comments.sent'))
      await reload()
    } catch (e: any) {
      if (alive.current) setError(e?.message || t('comments.sendFailed'))
    } finally {
      if (alive.current) setSending(false)
    }
  }

  async function remove(commentId: string) {
    if (!songId || deletingId) return
    setDeletingId(commentId)
    setError('')
    setNotice('')
    try {
      await api('commentAdd', { id: songId, commentId, t: '0', type: '0' })
      if (!alive.current) return
      setList((rows) => rows.filter((row) => row.id !== commentId))
      setHot((rows) => rows.filter((row) => row.id !== commentId))
      setTotal((value) => Math.max(0, value - 1))
      setNotice(t('comments.deleted'))
    } catch (e: any) {
      if (alive.current) setError(e?.message || t('comments.deleteFailed'))
    } finally {
      if (alive.current) setDeletingId('')
    }
  }

  async function loadMore() {
    if (!songId || loadingRef.current || !hasMore) return
    loadingRef.current = true
    setLoading(true)
    try {
      const body = await api('comments', { id: songId, limit: PAGE, offset })
      if (!alive.current) return
      const rows = Array.isArray(body?.comments)
        ? (body.comments.map(pickComment).filter(Boolean) as Comment[])
        : []
      setList((current) => [...current, ...rows])
      setOffset((current) => current + rows.length)
      setTotal(Number(body?.total ?? 0) || 0)
      setHasMore(body?.more === true && rows.length > 0)
    } catch (e: any) {
      if (alive.current) setError(e?.message || t('comments.couldntLoad'))
    } finally {
      if (alive.current) {
        setLoading(false)
        loadingRef.current = false
      }
    }
  }

  const hotIds = useMemo(() => new Set(hot.map((c) => c.id)), [hot])

  if (!song)
    return (
      <div className="comments-panel comments-empty-state">
        <MessageCircle size={26} aria-hidden="true" />
        <strong>{t('comments.noTrack')}</strong>
        <p>{t('comments.noTrackHint')}</p>
      </div>
    )

  return (
    <div className="comments-panel">
      <header className="comments-track">
        {song.cover ? (
          <img src={song.cover} alt="" loading="lazy" />
        ) : (
          <span className="comments-track-art">
            <Disc3 size={20} aria-hidden="true" />
          </span>
        )}
        <div>
          <strong>{song.name}</strong>
          <small>
            {onArtist ? (
              <MusicianNames credits={song.artists} fallback={song.artist} onOpen={onArtist} />
            ) : (
              song.artist
            )}
            {song.duration > 0 ? ` · ${clock(song.duration)}` : ''}
          </small>
        </div>
        {total > 0 && (
          <span className="comments-count">{t('comments.total', { count: total })}</span>
        )}
      </header>

      {selfUid ? (
        <form
          className="comments-composer"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <textarea
            className="comments-input"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder={t('comments.writePrompt')}
            maxLength={140}
            rows={2}
            disabled={sending}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void submit()
            }}
          />
          <div className="comments-composer-foot">
            <span className="comments-counter">{draft.length}/140</span>
            <button
              type="submit"
              className="comments-send"
              disabled={sending || !draft.trim()}
            >
              <Send size={13} aria-hidden="true" />
              {sending ? t('comments.sending') : t('comments.send')}
            </button>
          </div>
        </form>
      ) : (
        <p className="comments-signin">{t('comments.signInToComment')}</p>
      )}

      {notice && (
        <p className="comments-notice" role="status">
          {notice}
        </p>
      )}

      {error && (
        <p className="comments-error" role="alert">
          {error}
        </p>
      )}

      {hot.length > 0 && (
        <section className="comments-section">
          <h2>
            <Flame size={15} aria-hidden="true" />
            {t('comments.hot')}
          </h2>
          <ul className="comments-list">
            {hot.map((comment) => (
              <CommentRow
                key={`hot-${comment.id}`}
                comment={comment}
                deleting={deletingId === comment.id}
                onDelete={
                  selfUid && comment.user.uid === selfUid
                    ? () => void remove(comment.id)
                    : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}

      <section className="comments-section">
        <h2>
          <MessageCircle size={15} aria-hidden="true" />
          {t('comments.latest')}
        </h2>
        {list.length === 0 && !loading ? (
          <div className="comments-empty">
            <MessageCircle size={20} aria-hidden="true" />
            <span>{t('comments.beFirst')}</span>
          </div>
        ) : (
          <ul className="comments-list">
            {list
              .filter((comment) => !hotIds.has(comment.id))
              .map((comment) => (
                <CommentRow
                  key={comment.id}
                  comment={comment}
                  deleting={deletingId === comment.id}
                  onDelete={
                    selfUid && comment.user.uid === selfUid
                      ? () => void remove(comment.id)
                      : undefined
                  }
                />
              ))}
          </ul>
        )}

        {hasMore && (
          <button type="button" className="comments-more" onClick={() => void loadMore()} disabled={loading}>
            {loading ? t('comments.loading') : t('comments.loadMore')}
          </button>
        )}
        {loading && list.length === 0 && (
          <div className="comments-empty" role="status">
            <span className="comments-spinner" aria-hidden="true" />
            {t('comments.loading')}
          </div>
        )}
      </section>
    </div>
  )
}
