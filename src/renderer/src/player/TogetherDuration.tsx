import { t } from '../../../shared/ui-language'

export interface TogetherStats {
  /** Lifetime seconds the two of you have listened together. */
  totalSeconds: number
  /** Seconds in the room that is open right now. */
  currentSeconds: number
  /** How many sessions the pair has had. */
  listenCount: number
  /** When the pair first listened together, e.g. "2026-11-21 22:09:07". */
  firstListen: string
}

/** `706 小时 30 分` / `47 分钟` / `刚刚开始`. */
export function formatWatchTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 60) return t('room.justStarted')
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('room.minutes', { minutes })
  const hours = Math.floor(minutes / 60)
  return t('room.hoursMinutes', { hours, minutes: minutes % 60 })
}

/**
 * How long the two of you have listened together.
 *
 * The number comes from `relation/statistics/get/v2`, the same call the official
 * client makes when it opens a room. `totalConnectionTime` is the lifetime figure
 * the phone shows; the room's own start time is a much smaller number, and using
 * it here is why this widget read 259 hours when the app reports 700+.
 */
export function TogetherWatchTime({ stats }: { stats: TogetherStats | null }) {
  if (!stats || !stats.totalSeconds) return null
  const lifetime = formatWatchTime(stats.totalSeconds)
  const detail = [
    stats.firstListen ? t('room.sinceFirst', { date: stats.firstListen.slice(0, 10) }) : '',
    stats.listenCount ? t('room.sessionCount', { count: stats.listenCount }) : '',
    stats.currentSeconds
      ? t('room.thisSession', { time: formatWatchTime(stats.currentSeconds) })
      : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <span className="together-watch" title={detail}>
      <ClockGlyph />
      {lifetime}
    </span>
  )
}

function ClockGlyph() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Milestone stars.
 *
 * NetEase's own "点亮星星" is a limited-time campaign: listen together for thirty
 * seconds a day, seven days running, and you light one star a night. That tally
 * is served as `streak`, but the endpoint returns null for this pair, so there is
 * no real campaign number to show. Drawing one anyway would be inventing data.
 *
 * These stars are instead derived from the lifetime figure the server does send:
 * every 100 hours lights one, up to the seven the campaign used. The rule is
 * stated in the tooltip so nobody mistakes it for the campaign tally.
 */
const HOURS_PER_STAR = 100
const STAR_SLOTS = 7

export function TogetherStars({ stats }: { stats: TogetherStats | null }) {
  if (!stats || !stats.totalSeconds) return null
  const hours = Math.floor(stats.totalSeconds / 3600)
  const lit = Math.min(STAR_SLOTS, Math.floor(hours / HOURS_PER_STAR))
  if (lit < 1) return null
  const detail = t('room.starMilestone', {
    hours,
    per: HOURS_PER_STAR,
    lit,
    slots: STAR_SLOTS,
  })
  return (
    <span className="together-stars" title={detail} aria-label={detail}>
      {Array.from({ length: STAR_SLOTS }, (_, i) => (
        <StarGlyph key={i} filled={i < lit} />
      ))}
    </span>
  )
}

function StarGlyph({ filled }: { filled?: boolean }) {
  return (
    <svg
      width="11"
      height="11"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <path
        d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9z"
        strokeLinejoin="round"
      />
    </svg>
  )
}
