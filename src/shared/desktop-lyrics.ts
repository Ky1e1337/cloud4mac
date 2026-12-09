/**
 * The desktop lyric bar is its own window, so the main window has to hand it
 * everything it draws. Only the visible slice is sent — a whole line list would
 * be re-sent on every tick for no benefit.
 */
export interface DesktopLyricState {
  songId: string
  title: string
  artist: string
  /** The line being sung right now; empty when nothing matches. */
  current: string
  /** The line after it, shown dimmed as a hint. */
  next: string
  translation: string
  playing: boolean
  /** 0..1, used for the thin progress rail. */
  progress: number
}

export const EMPTY_LYRIC_STATE: DesktopLyricState = {
  songId: '',
  title: '',
  artist: '',
  current: '',
  next: '',
  translation: '',
  playing: false,
  progress: 0,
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
