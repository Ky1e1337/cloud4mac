/** One lyric line as the bar draws it. */
export interface LyricLineView {
  /** Position in the display list; the renderer keys on it. */
  index: number
  text: string
  translation: string
  /** Start time in ms — used for React keys only. */
  time: number
}

/**
 * The desktop lyric bar is its own window, so the main window has to hand it
 * everything it draws.
 *
 * The whole line list travels with every push. That costs a little more IPC
 * than sending one line, but the bar draws a scrolling column and would
 * otherwise have no way to show what comes next; the list only changes when the
 * song does, and the push is skipped when nothing the bar shows has changed.
 */
export interface DesktopLyricState {
  songId: string
  title: string
  artist: string
  /** Album artwork URL; the `cover` background mode tints the card with it. */
  cover: string
  /** Every displayable line, credits already removed. */
  lines: LyricLineView[]
  /** Index of the line being sung, or -1 before the first. */
  activeIndex: number
  /** The line being sung right now; empty when nothing matches. */
  current: string
  /** The line after it, shown dimmed as a hint. */
  next: string
  translation: string
  playing: boolean
  /** 0..1, used for the thin progress rail. */
  progress: number
  canPrevious: boolean
  canNext: boolean
}

export const EMPTY_LYRIC_STATE: DesktopLyricState = {
  songId: '',
  title: '',
  artist: '',
  cover: '',
  lines: [],
  activeIndex: -1,
  current: '',
  next: '',
  translation: '',
  playing: false,
  progress: 0,
  canPrevious: false,
  canNext: false,
}

/**
 * What the user can change about the bar's looks.
 *
 * `blur` is macOS system vibrancy, not CSS `backdrop-filter`: inside a
 * transparent window the CSS filter has nothing to blur (it cannot sample the
 * desktop), while vibrancy is composited by the window server and does.
 */
export interface LyricAppearance {
  /** Scrolling column instead of one line. */
  scroll: boolean
  /** System vibrancy behind the card. */
  blur: boolean
  /** Card opacity, 0-100. */
  opacity: number
  /**
   * `solid` draws a flat card, `cover` tints it with the current artwork, and
   * `custom` uses an image the user picked. The image itself is NOT stored
   * here: it lives as a file in userData, so dragging the opacity slider does
   * not rewrite megabytes of base64 on every tick.
   */
  background: 'solid' | 'cover' | 'custom'
}

export const DEFAULT_APPEARANCE: LyricAppearance = {
  scroll: true,
  blur: true,
  opacity: 72,
  background: 'solid',
}

/** Where the bar sits, persisted between runs. */
export interface LyricWindowBounds {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Credit lines ("作词 : …", "Producer: …") carry timestamps but are not lyrics.
 * A floating bar that shows them reads as a bug, so they are dropped before
 * picking the line being sung.
 *
 * Kept as a function rather than baked into the parser: the translation track is
 * aligned to the original by timestamp, so dropping lines there would break the
 * pairing between the two.
 */
const CREDIT = /^(作词|作曲|编曲|制作人|词|曲|演唱|原唱|和声|混音|母带|录音|吉他|贝斯|鼓|键盘|弦乐|监制|出品|发行|统筹|策划|设计|配唱|producer|mix(?:ing)?|master(?:ing)?|program|arrang\w*|compos\w*|lyric\w*)\s*[:：]/i

export function isCreditLine(text: string): boolean {
  return CREDIT.test(text.trim())
}

/** The lines a lyric bar should consider, in order. */
export function lyricDisplayLines<T extends { text: string }>(lines: T[]): T[] {
  return lines.filter((line) => !isCreditLine(line.text))
}

/**
 * Index of the line being sung at `position` (seconds), or -1 before the first.
 * `lines` must be sorted by time.
 */
export function activeLyricIndex<T extends { time: number }>(lines: T[], position: number): number {
  let index = -1
  while (lines[index + 1] && lines[index + 1].time <= position) index++
  return index
}
