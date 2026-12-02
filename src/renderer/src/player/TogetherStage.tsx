import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { t } from '../../../shared/ui-language'
import type { useParty } from '../useParty'
import { TogetherWatchTime } from './TogetherDuration'

type Party = ReturnType<typeof useParty>

const MAX_VISIBLE_MEMBERS = 5

function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false)
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)')
    const sync = () => setReduced(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])
  return reduced
}

/** Host first, then everyone else in arrival order. */
function orderMembers(party: Party, selfUid?: string) {
  const hostUid = party.room?.creatorUid
  const rows = [...party.members]
  return rows.sort((a, b) => {
    if (a.uid === hostUid) return -1
    if (b.uid === hostUid) return 1
    if (a.uid === selfUid) return -1
    if (b.uid === selfUid) return 1
    return 0
  })
}

function MemberAvatar({
  avatar,
  nickname,
  self,
  host,
  index,
}: {
  avatar: string
  nickname: string
  self: boolean
  host: boolean
  index: number
}) {
  return (
    <li
      className="together-member"
      data-self={self || undefined}
      data-host={host || undefined}
      title={host ? `${nickname} · ${t('together.host')}` : nickname}
      style={{ ['--join-index' as string]: index }}
    >
      <span className="together-member-ring" aria-hidden="true" />
      {avatar ? (
        <img src={avatar} alt="" aria-hidden="true" draggable={false} />
      ) : (
        <span className="together-member-fallback" aria-hidden="true">
          {nickname.slice(0, 1)}
        </span>
      )}
    </li>
  )
}

/**
 * The shared-listening stage: participating avatars arc above the artwork while
 * the artwork sits inside a slow aura. Rendered only while a room is active.
 */
export function TogetherStage({ party: p, children }: { party: Party; children: ReactNode }) {
  const reduced = usePrefersReducedMotion()
  const selfUid = p.account?.userId ? String(p.account.userId) : undefined
  const hostUid = p.room?.creatorUid

  const members = useMemo(() => orderMembers(p, selfUid), [p.members, hostUid, selfUid])
  const visible = members.slice(0, MAX_VISIBLE_MEMBERS)
  const hidden = Math.max(0, members.length - visible.length)
  const count = p.onlineCount ?? members.length

  if (!p.room) return <>{children}</>

  return (
    <div
      className="together-stage"
      data-reduced-motion={reduced || undefined}
      aria-label={t('together.stageLabel')}
    >
      <div className="together-stage-aura" aria-hidden="true" />
      <ul
        className="together-stage-pair"
        style={{ ['--member-count' as string]: Math.max(1, visible.length) }}
        aria-label={t('together.membersLabel')}
      >
        {visible.map((m, i) => (
          <MemberAvatar
            key={m.uid}
            avatar={m.avatar}
            nickname={m.nickname}
            self={m.uid === selfUid}
            host={m.uid === hostUid}
            index={i}
          />
        ))}
        {hidden > 0 && (
          <li className="together-member together-member-more" aria-hidden="true">
            +{hidden}
          </li>
        )}
      </ul>
      <div className="together-stage-cover">{children}</div>
      <p className="together-stage-status" role="status">
        <span className="together-stage-dot" aria-hidden="true" />
        {count > 1 ? t('room.listeningCount', { count }) : t('common.listenTogether')}
        {p.duoStats?.totalSeconds ? (
          <>
            <span className="together-stage-sep" aria-hidden="true" />
            <TogetherWatchTime stats={p.duoStats} />
          </>
        ) : null}
      </p>
    </div>
  )
}

/** Compact avatar rail used where the artwork is hidden (lyrics focus). */
export function TogetherBadge({ party: p }: { party: Party }) {
  const selfUid = p.account?.userId ? String(p.account.userId) : undefined
  const hostUid = p.room?.creatorUid
  const visible = orderMembers(p, selfUid).slice(0, MAX_VISIBLE_MEMBERS)
  const count = p.onlineCount ?? p.members.length
  if (!p.room) return null
  return (
    <div className="together-badge" role="status" aria-label={t('together.membersLabel')}>
      <span className="together-badge-stack" aria-hidden="true">
        {visible.map((m) => (
          <span className="together-badge-avatar" key={m.uid} data-host={m.uid === hostUid || undefined}>
            {m.avatar ? <img src={m.avatar} alt="" draggable={false} /> : <i>{m.nickname.slice(0, 1)}</i>}
          </span>
        ))}
      </span>
      <span>{count > 1 ? t('room.listeningCount', { count }) : t('common.listenTogether')}</span>
      {p.duoStats?.totalSeconds ? (
        <>
          <span className="together-stage-sep" aria-hidden="true" />
          <TogetherWatchTime stats={p.duoStats} />
        </>
      ) : null}
    </div>
  )
}
