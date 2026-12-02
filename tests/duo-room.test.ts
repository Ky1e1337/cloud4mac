/**
 * The reference implementation's own test cases, translated from Enji's
 * `together.rs` (MIT). If these pass, the bookkeeping matches the client that
 * is known to work against this protocol.
 */
import { describe, expect, it } from 'vitest'
import {
  COMMAND,
  Command,
  LIST,
  Playback,
  TogetherRoom,
  commandPosition,
  ids,
  readCommand,
} from '../src/renderer/src/duo-room'

const ME = '7'
const FRIEND = '8'

function room() {
  return new TogetherRoom({ id: 'r1', creator: ME, me: ME })
}

function state(list: unknown[], command: unknown) {
  return {
    playlist: {
      displayList: { result: list },
      playMode: 'ORDER_LOOP',
      version: [{ userId: ME, version: 1 }],
    },
    playCommand: command,
  }
}

function command(
  user: string,
  seq: number,
  song: number,
  status: 'PLAY' | 'PAUSE',
  progress: number,
  server: number,
) {
  return {
    userId: user,
    clientSeq: seq,
    targetSongId: String(song),
    playStatus: status,
    progress,
    serverSeq: server,
    commandType: 'GOTO',
  }
}

function playing(song: number): Playback {
  return { song: String(song), playing: true, progress: 1000 }
}

function commandInfo(report: { body: Record<string, unknown> }) {
  return JSON.parse(String(report.body.commandInfo))
}

describe('together room (reference behaviour)', () => {
  it('what the other side does is news once', () => {
    const r = room()
    const answer = state([1, 2], command(FRIEND, 3, 2, 'PLAY', 5000, 2_000_000_000_000))
    const news = r.read(answer)
    expect(news.list).toEqual(['1', '2'])
    expect(news.command?.playback).toEqual({ song: '2', playing: true, progress: 5000 })
    expect(r.read(answer)).toEqual({})
  })

  it('our own commands do not come back as news', () => {
    const r = room()
    r.read(state([1, 2], command(FRIEND, 1, 1, 'PLAY', 0, 100)))
    const reports = r.report(playing(2), false, ['1', '2'], 'ORDER_LOOP')
    expect(reports.length).toBe(1)
    const info = commandInfo(reports[0])
    expect(info.commandType).toBe('GOTO')
    expect(info.formerSongId).toBe('1')
    const seq = info.clientSeq as number

    // The room still shows the old command for a moment: that is no news.
    expect(r.read(state([1, 2], command(FRIEND, 1, 1, 'PLAY', 0, 100)))).toEqual({})
    // Then ours, which must not move us back to where it was sent from.
    expect(r.read(state([1, 2], command(ME, seq, 2, 'PLAY', 1000, 200)))).toEqual({})
    // And the friend's next one is heard again.
    const news = r.read(state([1, 2], command(FRIEND, seq + 1, 1, 'PAUSE', 0, 300)))
    expect(news.command?.playback.playing).toBe(false)
  })

  it('the same account on another device is the other side', () => {
    const r = room()
    const news = r.read(state([1], command(ME, 9, 1, 'PLAY', 0, 100)))
    expect(news.command).toBeDefined()
  })

  it('an old answer does not undo a newer one', () => {
    const r = room()
    r.read(state([1, 2], command(FRIEND, 5, 2, 'PLAY', 0, 500)))
    const news = r.read(state([1, 2], command(FRIEND, 4, 1, 'PLAY', 0, 400)))
    expect(news.command).toBeUndefined()
  })

  it('only what changed is reported', () => {
    const r = room()
    const first = r.report(playing(1), false, ['1', '2'], 'ORDER_LOOP')
    expect(first.map((one) => one.path)).toEqual([LIST, COMMAND])
    expect(r.report(playing(1), false, ['1', '2'], 'ORDER_LOOP')).toEqual([])

    const kind = (reports: ReturnType<typeof r.report>) =>
      commandInfo(reports[0]).commandType

    const paused: Playback = { ...playing(1), playing: false }
    expect(kind(r.report(paused, false, ['1', '2'], 'ORDER_LOOP'))).toBe('PAUSE')
    expect(kind(r.report(playing(1), false, ['1', '2'], 'ORDER_LOOP'))).toBe('PLAY')
    expect(kind(r.report(playing(1), true, ['1', '2'], 'ORDER_LOOP'))).toBe('PROGRESS')
    expect(kind(r.report(playing(2), false, ['1', '2'], 'ORDER_LOOP'))).toBe('GOTO')
  })

  it('each side keeps its own version of the list', () => {
    const r = room()
    // Seen a list carrying both members' versions first.
    r.read({
      playlist: {
        displayList: { result: [] },
        playMode: 'RANDOM',
        version: [
          { userId: ME, version: 4 },
          { userId: FRIEND, version: 9 },
        ],
      },
      playCommand: null,
    })
    // Reset so the first report actually sends the list.
    const fresh = new TogetherRoom({ id: 'r1', creator: ME, me: ME })
    ;(fresh as unknown as { versions: unknown[] }).versions = [
      { userId: ME, version: 4 },
      { userId: FRIEND, version: 9 },
    ]
    const reports = fresh.report(playing(1), false, ['1'], 'RANDOM')
    const param = JSON.parse(String(reports[0].body.playlistParam))
    expect(param.playMode).toBe('RANDOM')
    expect(param.displayList).toEqual(['1'])
    const versions = param.version as Array<{ userId: string; version: number }>
    expect(versions).toContainEqual({ userId: ME, version: 5 })
    expect(versions).toContainEqual({ userId: FRIEND, version: 9 })
  })

  it('a playing song is further on than the command said', () => {
    const at = 2_000_000_000_000
    const roomCommand = readCommand(command(FRIEND, 1, 1, 'PLAY', 10_000, at)) as Command
    expect(commandPosition(roomCommand, at + 3000, at + 3000)).toBe(13)

    const paused = readCommand(command(FRIEND, 1, 1, 'PAUSE', 10_000, at)) as Command
    expect(commandPosition(paused, at + 3000, at + 3000)).toBe(10)

    // A clock far off is not believed: count from when it was received.
    expect(commandPosition(roomCommand, at + 3_600_000, at + 3_599_000)).toBe(11)
  })

  it('failures slow the reads down', () => {
    const r = room()
    expect(r.readDue(0)).toBe(true)
    r.reading(0)
    expect(r.readDue(0)).toBe(false)
    expect(r.struggling).toBe(false)
    r.failed()
    r.failed()
    expect(r.struggling).toBe(true)
    r.read(state([], null))
    expect(r.struggling).toBe(false)
  })

  it('the room sets how often it hears from us', () => {
    const r = room()
    expect(r.heartbeat(playing(1), 0)).not.toBeNull()
    expect(r.heartbeat(playing(1), 1)).toBeNull()
    r.heartbeatAnswered({ timeSpan: 30 })
    expect(r.heartbeatEvery).toBe(30_000)
    r.heartbeatAnswered({ timeSpan: 9000 })
    expect(r.heartbeatEvery).toBe(60_000)
  })

  it('it reads song ids however the room lists them', () => {
    expect(ids([1, '2', { songId: 3 }, { id: '4' }, 0, 1])).toEqual(['1', '2', '3', '4'])
    expect(ids(null)).toEqual([])
  })
})

describe('regressions found in the desktop client', () => {
  it('our own command echoed over IM is not news', () => {
    const r = room()
    r.read(state([1, 2], command(FRIEND, 1, 1, 'PLAY', 0, 100)))
    const reports = r.report(playing(1), true, ['1', '2'], 'ORDER_LOOP')
    const seq = commandInfo(reports[0]).clientSeq as number
    const at = Date.now()
    // The push channel delivers our own command with an empty user field, which
    // used to make it look like someone else's and undo the drag.
    const pushed = r.push({
      playback: { song: '1', playing: true, progress: 9000 },
      serverTime: at,
      clientSeq: seq,
      user: '',
    })
    expect(pushed.command).toBeUndefined()
  })

  it('a replayed chatroom message does not move the room backwards', () => {
    const r = room()
    const now = Date.now()
    r.push({
      playback: { song: '2', playing: true, progress: 5000 },
      serverTime: now,
      clientSeq: 10,
      user: FRIEND,
    })
    // Chatrooms replay history on connect; a 5-minute-old command is not news.
    const replayed = r.push({
      playback: { song: '1', playing: false, progress: 0 },
      serverTime: now - 300_000,
      clientSeq: 5,
      user: FRIEND,
    })
    expect(replayed.command).toBeUndefined()
    expect(r.known?.song).toBe('2')
  })

  it('a command the other device sent on the same account is still news', () => {
    const r = room()
    const news = r.push({
      playback: { song: '1', playing: false, progress: 1000 },
      serverTime: Date.now(),
      clientSeq: 77,
      user: ME,
    })
    expect(news.command).toBeDefined()
  })
})

describe('track switching', () => {
  it('the room confirming our own GOTO reaches the player', () => {
    const r = room()
    r.read(state([1, 2], command(FRIEND, 1, 1, 'PLAY', 0, 1000)))
    // Ask the room to move to track 2; locally we still hold track 1.
    const report = r.requestGoto('2', { song: '1', playing: true, progress: 5000 })
    const seq = commandInfo(report).clientSeq as number
    // The room answers with our own command for track 2. It must come back as
    // news, otherwise nothing ever tells the local player to switch.
    const news = r.read(state([1, 2], command(ME, seq, 2, 'PLAY', 0, 2000)))
    expect(news.command?.playback.song).toBe('2')
    // And only once.
    expect(r.read(state([1, 2], command(ME, seq, 2, 'PLAY', 0, 2000)))).toEqual({})
  })

  it('an ordinary report is not replayed to the player', () => {
    const r = room()
    r.read(state([1], command(FRIEND, 1, 1, 'PLAY', 0, 1000)))
    // A pause we already performed locally: its echo must be ignored.
    const reports = r.report({ song: '1', playing: false, progress: 5000 }, false, ['1'], 'ORDER_LOOP')
    const seq = commandInfo(reports[0]).clientSeq as number
    expect(r.read(state([1], command(ME, seq, 1, 'PAUSE', 5000, 2000)))).toEqual({})
  })
})
