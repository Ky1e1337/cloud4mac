/**
 * Two-person listen-together rooms.
 *
 * Translated from Enji's `modules/enji/core/src/together.rs` (MIT), which is the
 * reference implementation for this protocol and is known to behave correctly.
 * The design is kept as-is on purpose:
 *
 * - The room's state is read on a timer. There is no channel to subscribe to.
 * - Every command the room accepts is stamped by the server, and that stamp
 *   tells where the song is *now* — the `progress` field alone is a snapshot
 *   taken when the command was issued.
 * - Our own commands do not come back as news, and neither does the room's
 *   answer from before they landed. That window is what keeps a pause from
 *   being undone by the next poll.
 *
 * Everything here is bookkeeping: which answers are news, and what to report.
 * No network, no player, no React.
 */

/** A difference from the room smaller than this is left alone. */
export const CLOSE_ENOUGH = 2.0

/** How often the room is read, and the longest wait after failures. */
export const POLL_MS = 2000
export const LONGEST_POLL_MS = 30_000
/** How long a command of ours may take to show in the room before the room counts. */
export const ECHO_WAIT_MS = 10_000
/** How many of our sequence numbers are remembered. */
const REMEMBERED = 64

export const STATUS = '/api/listen/together/status/get'
export const CREATE = '/api/listen/together/room/create'
export const ACCEPT = '/api/listen/together/play/invitation/accept'
export const END = '/api/listen/together/end/v2'
export const READ = '/api/listen/together/sync/playlist/get'
export const HEARTBEAT = '/api/listen/together/heartbeat'
export const COMMAND = '/api/listen/together/play/command/report'
export const LIST = '/api/listen/together/sync/list/command/report'

export type PlayStatus = 'PLAY' | 'PAUSE'
export type CommandKind = 'GOTO' | 'PLAY' | 'PAUSE' | 'PROGRESS' | 'NEXT' | 'PREVIOUS'

/** What plays here or in the room. */
export interface Playback {
  song: string
  playing: boolean
  /** Where the song is, in milliseconds. */
  progress: number
}

/** The room's last playback command. */
export interface Command {
  playback: Playback
  serverTime: number
  clientSeq: number
  user: string
}

/** What is new in the room. */
export interface News {
  /** The shared list, when it changed. */
  list?: string[]
  /** The play mode as the room names it, when the list changed. */
  mode?: string
  command?: Command
}

/** A report to make, as the path and the body. */
export interface Report {
  path: string
  body: Record<string, unknown>
}

function number(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return Number(value)
  return undefined
}

/** Song ids as the room lists them: numbers, strings, or objects with one. */
export function ids(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of value) {
    const raw =
      item && typeof item === 'object'
        ? ((item as Record<string, unknown>).songId ??
          (item as Record<string, unknown>).id)
        : item
    const id = number(raw)
    if (id === undefined || id <= 0) continue
    const text = String(id)
    if (seen.has(text)) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

export function readCommand(value: unknown): Command | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const song = number(raw.targetSongId)
  if (song === undefined || song <= 0) return null
  const status = raw.playStatus
  if (status !== 'PLAY' && status !== 'PAUSE') return null
  return {
    playback: {
      song: String(song),
      playing: status === 'PLAY',
      progress: Math.max(0, number(raw.progress) ?? 0),
    },
    serverTime: number(raw.serverSeq) ?? 0,
    clientSeq: number(raw.clientSeq) ?? 0,
    user: String(number(raw.userId) ?? 0),
  }
}

/**
 * Where the song is by `now`, in seconds.
 *
 * The room's own clock is used when it is plausible; otherwise the moment we
 * received the answer is. A paused room does not move.
 */
export function commandPosition(
  command: Command,
  now: number,
  received: number,
): number {
  const progress = command.playback.progress
  if (!command.playback.playing) return progress / 1000
  const trusted =
    command.serverTime > 1_000_000_000_000 &&
    Math.abs(now - command.serverTime) < 600_000
  const from = trusted ? command.serverTime : received
  return (progress + Math.max(0, now - from)) / 1000
}

export interface RoomOptions {
  id: string
  creator: string
  me: string
}

/** Being in a room. */
export class TogetherRoom {
  readonly id: string
  readonly creator: string
  readonly me: string

  private sequence = 0
  /** The numbers of the commands we sent, the latest last. */
  private sent: number[] = []
  /** The last command acted on, and the newest server time seen. */
  private seen: { serverTime: number; user: string; clientSeq: number } | null = null
  private newest = 0
  /** A command of ours still on its way into the room. */
  private awaiting: { sequence: number; at: number } | null = null
  /** The room's list and mode last, with each member's version. */
  private listKey = ''
  private versions: unknown[] = []
  /** The room's last command heard, kept whole so its stamp stays available. */
  private lastCommand: Command | null = null
  /** The room's last playback as we know it (used to decide what to report). */
  private last: Playback | null = null
  /**
   * A track switch we asked the room for but have not applied locally yet.
   * Without this the echo of our own GOTO would be discarded as "ours" and the
   * player would keep playing the previous track.
   */
  private pendingGoto: string | null = null
  private failures = 0
  private readAt: number | null = null
  private membersAt: number | null = null
  private heartbeatAt: number | null = null
  heartbeatEvery = 20_000

  constructor({ id, creator, me }: RoomOptions) {
    this.id = id
    this.creator = creator
    this.me = me
  }

  /** Whether this side moves the room on when a song ends. */
  get leads(): boolean {
    return this.creator === this.me
  }

  /** Whether the room is due to be read. */
  readDue(now = Date.now()): boolean {
    const wait = Math.min(POLL_MS * 2 ** Math.min(this.failures, 4), LONGEST_POLL_MS)
    return this.readAt === null || now - this.readAt >= wait
  }

  membersDue(now = Date.now()): boolean {
    return this.membersAt === null || now - this.membersAt >= 15_000
  }

  reading(now = Date.now()): void {
    this.readAt = now
  }

  readingMembers(now = Date.now()): void {
    this.membersAt = now
  }

  /** A read failed: the next one waits longer. */
  failed(): void {
    this.failures += 1
  }

  /** Whether the connection is failing. */
  get struggling(): boolean {
    return this.failures > 1
  }

  /**
   * Where the room's song is right now, in milliseconds, and which song.
   * `received` is when the answer carrying the command arrived.
   */
  roomPlayback(now = Date.now(), received = now): Playback | null {
    if (!this.lastCommand) return null
    const seconds = commandPosition(this.lastCommand, now, received)
    return {
      song: this.lastCommand.playback.song,
      playing: this.lastCommand.playback.playing,
      progress: Math.max(0, Math.round(seconds * 1000)),
    }
  }

  /** What the room plays as far as we know. */
  get known(): Playback | null {
    return this.last ? { ...this.last } : null
  }

  /**
   * Whether the room's answer is describing a command we sent.
   *
   * The sequence number is the reliable half: it is ours and monotonic per room.
   * The user id is not — chatroom messages do not always carry `from`, and the
   * command body may omit `userId`, which made our own echo look like someone
   * else's and applied a stale state over what the user just did.
   */
  private isOurs(command: Command): boolean {
    // Sequence number alone. Two devices on the same account are still two
    // listeners, so the user id must not decide this: a command the other device
    // sent carries our own id but a sequence number we never issued.
    return command.clientSeq > 0 && this.sent.includes(command.clientSeq)
  }

  private isSeen(command: Command): boolean {
    return (
      this.seen?.serverTime === command.serverTime &&
      this.seen.user === command.user &&
      this.seen.clientSeq === command.clientSeq
    )
  }

  private remember(command: Command): void {
    this.seen = {
      serverTime: command.serverTime,
      user: command.user,
      clientSeq: command.clientSeq,
    }
    this.newest = Math.max(this.newest, command.serverTime)
  }

  /**
   * What the room answered: its state, and what in it is news.
   *
   * The order of the checks is the whole point. While a command of ours is in
   * flight the room is still describing the state before it, so nothing in the
   * answer is news until our command appears (or the wait runs out).
   */
  read(data: unknown, now = Date.now()): News {
    this.failures = 0
    const root = (data ?? {}) as Record<string, any>
    const playlist = (root.playlist ?? {}) as Record<string, any>
    if (Array.isArray(playlist.version)) this.versions = playlist.version

    const command = readCommand(root.playCommand)
    if (command) {
      // Our numbers go on from the room's.
      this.sequence = Math.max(this.sequence, command.clientSeq)
    }

    const news: News = {}
    const list = ids(playlist.displayList?.result)
    const mode = typeof playlist.playMode === 'string' ? playlist.playMode : 'ORDER_LOOP'
    const key = `${JSON.stringify(list)} ${mode}`

    if (this.awaiting) {
      if (command && this.isOurs(command) && command.clientSeq >= this.awaiting.sequence) {
        this.remember(command)
        this.awaiting = null
        this.listKey = key
        // Our own track switch still has to reach the player.
        if (this.pendingGoto && command.playback.song === this.pendingGoto) {
          this.pendingGoto = null
          this.lastCommand = command
          this.last = { ...command.playback }
          news.command = command
          return news
        }
        return news
      }
      if (command && !this.isOurs(command) && command.serverTime > this.newest) {
        this.awaiting = null
      } else if (now - this.awaiting.at < ECHO_WAIT_MS) {
        return news
      } else {
        this.awaiting = null
      }
    }

    if (Array.isArray(playlist.displayList?.result) && key !== this.listKey) {
      this.listKey = key
      news.list = list
      news.mode = mode
    }

    if (command && !this.isSeen(command) && command.serverTime >= this.newest) {
      this.remember(command)
      if (!this.isOurs(command)) {
        this.lastCommand = command
        this.last = { ...command.playback }
        news.command = command
      }
    }
    return news
  }

  /**
   * A command pushed over the room's channel, applied the moment it lands.
   *
   * This is the same decision `read` makes for a poll, so a command that arrives
   * both ways is applied once: `remember` moves `newest` past it and the later
   * poll finds it already seen.
   */
  push(command: Command): News {
    const news: News = {}
    if (this.isSeen(command)) return news
    if (command.serverTime < this.newest) return news
    // A chatroom replays recent history on connect. Acting on one of those would
    // pause or jump the player to a state the room has already moved past.
    if (
      command.serverTime > 1_000_000_000_000 &&
      Date.now() - command.serverTime > 30_000
    )
      return news
    // Someone else moving the room cancels any command of ours still in flight.
    if (!this.isOurs(command)) this.awaiting = null
    this.remember(command)
    const ours = this.isOurs(command)
    // Our own GOTO still has to reach the player once.
    if (ours && this.pendingGoto === command.playback.song) {
      this.pendingGoto = null
      this.lastCommand = command
      this.last = { ...command.playback }
      news.command = command
      return news
    }
    if (!ours) {
      this.lastCommand = command
      this.last = { ...command.playback }
      news.command = command
    }
    return news
  }

  /**
   * What to report for what plays here now: the list and mode if they changed,
   * and a command if the room would not know. `seek` when the person moved
   * within the song.
   */
  report(now: Playback, seek: boolean, list: string[], mode: string): Report[] {
    const reports: Report[] = []
    const key = `${JSON.stringify(list)} ${mode}`
    if (key !== this.listKey) {
      this.listKey = key
      reports.push(this.listReport(list, mode))
    }
    let kind: CommandKind | null = null
    if (!this.last || this.last.song !== now.song) kind = 'GOTO'
    else if (seek) kind = 'PROGRESS'
    else if (this.last.playing !== now.playing) kind = now.playing ? 'PLAY' : 'PAUSE'
    if (kind) {
      reports.push(this.commandReport(kind, now))
      this.last = { ...now }
    }
    return reports
  }

  /**
   * Asks the room to play `song`. Unlike `report`, this is a request, not a
   * description of what is already playing here: the local player still holds the
   * previous track, so the room's confirmation must come back as news and be
   * applied locally.
   */
  requestGoto(song: string, now: Playback): Report {
    if (song !== this.last?.song) this.pendingGoto = song
    const report = this.commandReport('GOTO', { ...now, song })
    this.last = { ...now, song }
    return report
  }

  /**
   * Asks the room to move to the next or previous track. The room resolves the
   * target from its own shared list, which is exactly what the official client
   * does; sending a hand-picked id can disagree with the list the server holds.
   */
  skip(kind: 'NEXT' | 'PREVIOUS', current: Playback): Report {
    const report = this.commandReport(kind, current)
    this.last = { ...current }
    return report
  }

  private listReport(list: string[], mode: string): Report {
    const own =
      this.versions
        .map((one) => one as Record<string, unknown>)
        .find((one) => number(one.userId) === Number(this.me))?.['version'] ?? 0
    const mine = { userId: this.me, version: (number(own) ?? 0) + 1 }
    this.versions = this.versions.filter(
      (one) => number((one as Record<string, unknown>).userId) !== Number(this.me),
    )
    this.versions.push(mine)
    return {
      path: LIST,
      body: {
        roomId: this.id,
        playlistParam: JSON.stringify({
          commandType: 'REPLACE',
          version: this.versions,
          anchorSongId: '',
          anchorPosition: -1,
          playMode: mode,
          displayList: list,
          randomList: list,
        }),
      },
    }
  }

  private commandReport(kind: CommandKind, now: Playback): Report {
    this.sequence += 1
    this.sent.push(this.sequence)
    if (this.sent.length > REMEMBERED) this.sent.shift()
    this.awaiting = { sequence: this.sequence, at: Date.now() }
    const former = this.last ? this.last.song : '-1'
    // NEXT/PREVIOUS carry the current track: the room computes the destination.
    const skip = kind === 'NEXT' || kind === 'PREVIOUS'
    return {
      path: COMMAND,
      body: {
        roomId: this.id,
        commandInfo: JSON.stringify({
          commandType: kind,
          progress: skip ? 0 : now.progress,
          playStatus: skip ? 'PLAY' : now.playing ? 'PLAY' : 'PAUSE',
          formerSongId: former,
          targetSongId: now.song,
          clientSeq: this.sequence,
        }),
      },
    }
  }

  /** The room keeps going only while it is told someone is in it. */
  heartbeat(now: Playback, at = Date.now()): Report | null {
    if (this.heartbeatAt !== null && at - this.heartbeatAt < this.heartbeatEvery) return null
    this.heartbeatAt = at
    return {
      path: HEARTBEAT,
      body: {
        roomId: this.id,
        songId: now.song,
        playStatus: now.playing ? 'PLAY' : 'PAUSE',
        progress: String(now.progress),
      },
    }
  }

  /** The room says how often it wants to hear from us. */
  heartbeatAnswered(data: unknown): void {
    const root = (data ?? {}) as Record<string, unknown>
    const span = number(root.timeSpan)
    if (span && span > 0) this.heartbeatEvery = Math.max(5, Math.min(span, 60)) * 1000
  }
}
