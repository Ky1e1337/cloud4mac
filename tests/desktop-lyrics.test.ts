import { expect, it } from 'vitest'
import {
  activeLyricIndex,
  isCreditLine,
  lyricDisplayLines,
} from '../src/shared/desktop-lyrics'

it('treats a timestamped credit line as production metadata, not a lyric', () => {
  // These come straight out of real LRC files: they carry a timestamp, so the
  // player would otherwise "sing" them at the very start of the track.
  for (const text of [
    '作词 : MISTERK/河北吴孟达',
    '作曲 : 某人',
    '编曲:CXLD BLXXD',
    'Producer: Zan',
    '混音 : 某某',
    '母带：某某',
  ])
    expect(isCreditLine(text)).toBe(true)

  // A colon inside a lyric must not swallow the line.
  for (const text of [
    'M!$ter K 他早就把你已经忘了',
    '我说：算了吧',
    '凌晨三点：睡不着',
    '作曲系的同学',
  ])
    expect(isCreditLine(text)).toBe(false)
})

it('drops credits but keeps the remaining lines in order', () => {
  const lines = [
    { time: 0, text: '作词 : A' },
    { time: 0, text: '作曲 : B' },
    { time: 12_000, text: '第一句' },
    { time: 15_500, text: '第二句' },
  ]
  expect(lyricDisplayLines(lines).map((line) => line.text)).toEqual(['第一句', '第二句'])
})

it('finds the line being sung, and reports -1 before the first one', () => {
  const lines = [
    { time: 12_000, text: 'a' },
    { time: 15_000, text: 'b' },
    { time: 18_000, text: 'c' },
  ]
  // Position is in milliseconds here, matching parseLyrics output.
  expect(activeLyricIndex(lines, 0)).toBe(-1)
  expect(activeLyricIndex(lines, 11_999)).toBe(-1)
  expect(activeLyricIndex(lines, 12_000)).toBe(0)
  expect(activeLyricIndex(lines, 16_000)).toBe(1)
  // Past the end it stays on the last line rather than wrapping.
  expect(activeLyricIndex(lines, 99_000)).toBe(2)
})
