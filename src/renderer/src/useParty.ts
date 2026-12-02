import { getUiLanguage, t } from '../../shared/ui-language'
import { useEffect, useRef, useState } from 'react'
import { invitation, parseInvitation, toSong } from '../../shared/protocol'
import { TogetherRoom, ids } from './duo-room'
import { watchOutputDevices } from './audio-devices'
import {
  heartbeatInterval,
  parsePreviewCreator,
  parseRoomPlayback,
  parseRoomTags,
  parseSnapshot,
  shouldAccept,
  targetPosition,
} from '../../shared/multiplayer'
import type {
  Member,
  Method,
  Room,
  RoomPlayback,
  RoomQueueEntry,
  RoomSnapshot,
  Song,
  Trace,
} from '../../shared/types'
import { RoomPlayer } from './room-player'
import { buildRoomQueueHandoff, loadRoomQueueHandoff } from './room-queue-handoff'
import { RoomTransition } from './room-transition'
import { nextQueueIndex, type RepeatMode } from '../../shared/personal-queue'
import { RoomMatcher, type MatchPhase } from './room-match'
import {
  readPersonalQueue,
  rememberRoom,
  rememberedRoom,
  savePersonalQueue,
} from './playback-session'

export interface RoomSongCapture {
  roomId: string
  songId: string
  bizId: string
  uid: string
  epoch: number
}

function roomFromStatus(body: any) {
  const data = body?.data
  const snapshot = data?.multiLtRoomSnapshot
  if (snapshot?.roomId) return snapshot
  const status = data?.status
  // The server says we are in a room but sent no snapshot: treat as a transient miss.
  if (status === 'IN_ROOM' || status === 'RECONNECT_SUCCESS')
    throw new Error(t('party.roomStatusIsNotAvailableYet'))
  // Empty payload means "this account is not in a multi-match room", not an error.
  return null
}

/**
 * Classic two-person rooms answer on /api/listen/together/status/get, whose shape
 * is flat: data.roomInfo holds the room and data.inRoom says whether there is one.
 * Reshape it into the wire shape parseSnapshot already understands so members,
 * the chat room and the host are parsed by the same code path as multi rooms.
 */
function roomFromDuoStatus(body: any) {
  const data = body?.data
  if (!data || data.inRoom !== true) return null
  const info = data.roomInfo
  if (!info || typeof info.roomId !== 'string' || !info.roomId) return null
  return {
    roomId: info.roomId,
    __duo: true,
    multiRoomInfoDTO: {
      creatorId: info.creatorId,
      chatRoomId: info.chatRoomId,
      roomUsers: Array.isArray(info.roomUsers) ? info.roomUsers : undefined,
      // FRIEND rooms are the private two-person kind.
      roomBizType: info.roomType === 'FRIEND' ? 1 : (info.roomBizType ?? null),
      roomCreateTime: info.roomCreateTime ?? undefined,
    },
  }
}


/** The track after `current` in the room's list, wrapping at the end. */
function nextInOrder(order: string[], current?: string) {
  if (!order.length) return ''
  if (!current) return order[0]
  const at = order.indexOf(String(current))
  return at < 0 || at + 1 >= order.length ? order[0] : order[at + 1]
}

/** Queue rows for a duo room, built from the shared list and cached details. */
function buildDuoQueue(
  order: string[],
  tracks: Map<string, Song>,
  durations: Map<string, number>,
): RoomQueueEntry[] {
  return order.map((id) => ({
    songId: id,
    songBizId: id,
    songRcmdUid: '0',
    recommender: '',
    selfRecommended: false,
    uped: false,
    upCount: 0,
    upCountKnown: false,
    liked: false,
    likeCount: 0,
    track: tracks.get(id) ?? {
      id,
      name: t('common.unknownTrack'),
      artist: '',
      album: '',
      cover: '',
      duration: durations.get(id) ?? 0,
    },
  }))
}

/**
 * Fills in track lengths the duo command does not carry. `ids` must be a
 * comma-separated string: the bridge validates it as one, not as an array.
 */
async function fetchDuoDurations(
  api: (m: Method, a?: Record<string, unknown>) => Promise<any>,
  body: any,
  cache: Map<string, number>,
  tracks?: Map<string, Song>,
) {
  const ids: string[] = (body?.data?.playlist?.displayList?.result ?? []).map((id: unknown) =>
    String(id),
  )
  const missing = ids.filter((id) => !cache.has(id)).slice(0, 100)
  if (missing.length === 0) return
  try {
    const detail = await api('song', { ids: missing.join(',') })
    const list = detail?.songs ?? detail?.body?.songs ?? []
    for (const song of list) {
      const dur = Number(song?.dt ?? song?.duration)
      if (Number.isFinite(dur) && dur > 0 && song?.id != null) cache.set(String(song.id), dur)
      if (song?.id != null && tracks) tracks.set(String(song.id), toSong(song))
    }
  } catch {
    /* A missing duration only affects seek accuracy for that track. */
  }
}

export function useParty() {
  const [account, setAccount] = useState<any>(null)
  const accountRef = useRef<any>(null)
  const [session, setSession] = useState('')
  const [version, setVersion] = useState('')
  const language = getUiLanguage()
  useEffect(() => {
    let active = true
    window.together
      .sessionInfo()
      .then((data) => {
        if (!active) return
        setSession(data.reason)
        setVersion(data.version)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [language])
  useEffect(() => {
    if (version) document.title = t('party.musicPartyListenTogether', { version })
  }, [version, language])
  const qrGeneration = useRef(0)
  const [qr, setQr] = useState<{ key: string; qrimg: string } | null>(null)
  const [qrStatus, setQrStatus] = useState<
    { phase: 'waiting' | 'scanned' | 'expired' | 'confirmed' } | { phase: 'error'; message: string }
  >({ phase: 'waiting' })
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [room, setRoom] = useState<Room | null>(null)
  const roomRef = useRef<Room | null>(null)
  const [availableRoom, setAvailableRoom] = useState<RoomSnapshot | null>(null)
  const checkAvailableRoom = useRef<(() => Promise<void>) | null>(null)
  const [matchSong, setMatchSong] = useState<Song | null>(null)
  const matchSongRef = useRef<Song | null>(null)
  const [allowStrangerMatch, setAllowStrangerMatch] = useState(false)
  const [matchPhase, setMatchPhase] = useState<MatchPhase>(null)
  const matchingRef = useRef(false)
  const matcher = useRef<RoomMatcher | null>(null)
  const [preview, setPreview] = useState<any>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [memberError, setMemberError] = useState<{ detail?: string } | null>(null)
  const memberVersionRef = useRef(0)
  const [onlineCount, setOnlineCount] = useState<number | null>(null)
  const [roomPlayback, setRoomPlayback] = useState<RoomPlayback | null>(null)
  const [queueRevision, setQueueRevision] = useState(0)
  const reactionKey = JSON.stringify([account?.userId, room?.roomId, roomPlayback?.song?.songBizId])
  const [reaction, setReaction] = useState({ key: '', liked: false, count: 0 })
  const reactionReady = reaction.key === reactionKey
  const roomReaction = {
    loading: !reactionReady,
    liked: reactionReady && reaction.liked,
    count: Math.max(roomPlayback?.likeCount || 0, reactionReady ? reaction.count : 0),
  }
  const playbackRef = useRef<RoomPlayback | null>(null)
  const [songs, setSongs] = useState<Song[]>([])
  const [searched, setSearched] = useState(false)
  const [personalQueue, setPersonalQueue] = useState<string[]>([])
  const [personalIndex, setPersonalIndex] = useState(-1)
  const [repeatMode, setRepeatMode] = useState<RepeatMode>('order')
  const queueRef = useRef<{ ids: string[]; index: number; mode: RepeatMode }>({
    ids: [],
    index: -1,
    mode: 'order',
  })
  const personalSaved = useRef<Song | null>(null)
  const queueOwner = useRef('')
  const localPlayEpoch = useRef(0)
  const localPlayingId = useRef('')
  const refreshedSource = useRef('')
  const [current, setCurrent] = useState<Song | null>(null)
  const [position, setPosition] = useState(0)
  const positionRef = useRef(0)
  // The duo protocol needs a monotonically increasing clientSeq per room.
  // Next track in the duo room's shared playlist, refreshed on every poll.
  const duoNextSongId = useRef('')
  // Full shared order for the duo room, so previous/next can both be computed.
  const duoOrder = useRef<string[]>([])
  // Last playStatus seen for the duo room, so we only react to real changes.
  const duoPlayMode = useRef('ORDER_LOOP')
  // Negative sentinel: `performance.now()` starts near zero, so a plain 0 would
  // make the first poll fail the "60s since last fetch" test and never load stats.
  const duoStatsAt = useRef(-60_000)
  // When the listener last moved the rail; room answers are ignored briefly after.
  const seekGuard = useRef(0)
  // The room's bookkeeping, translated from the reference client.
  const duoRoom = useRef<TogetherRoom | null>(null)
  // Latest member rows, readable from callbacks without stale closures.
  const memberDirectory = useRef<Member[]>([])
  const [playing, setPlaying] = useState(false)
  const [auditioning, setAuditioning] = useState(false)
  const [volume, setVolume] = useState(0.6)
  const [health, setHealth] = useState(t('party.youHaventJoinedARoom'))
  const [traces, setTraces] = useState<Trace[]>([])
  const audio = useRef<HTMLAudioElement>(null)
  const syncPlayer = useRef<RoomPlayer | null>(null)
  const transition = useRef<RoomTransition | null>(null)
  const actionLock = useRef(false)
  // The device listener is registered once on mount, so it reaches the current
  // pause handler through a ref instead of a stale closure.
  const pauseLocallyRef = useRef<(() => void) | null>(null)
  // Set when the headphones came out. Cleared the moment the listener asks to
  // play again. Without it the room's PLAY would undo the pause on the next poll.
  const outputPaused = useRef(false)
  const generation = useRef(0)
  const leavingEpoch = useRef<number | null>(null)
  const interval = useRef(5000)
  const pollInFlight = useRef<Promise<void> | null>(null)
  const membersInFlight = useRef<Promise<void> | null>(null)
  // Track lengths for duo rooms: their command payload carries no duration.
  const duoDurations = useRef(new Map<string, number>())
  // Duo rooms keep a shared playlist on the server; cache its rows so the queue
  // drawer can show them without a multi-match endpoint (which rejects duo rooms).
  const [duoQueue, setDuoQueue] = useState<RoomQueueEntry[]>([])
  // Listening statistics for the pair, from the server. `totalSeconds` is the
  // lifetime figure a phone shows; the room's own clock is a different number.
  const [duoStats, setDuoStats] = useState<{
    totalSeconds: number
    currentSeconds: number
    listenCount: number
    firstListen: string
  } | null>(null)
  // Full song details for the duo queue rows, filled by the same fetch as durations.
  const duoTracks = useRef(new Map<string, Song>())
  const disconnected = useRef(false)
  const audioFailure = useRef<{ song: string; until: number } | null>(null)
  function updateDirectory(incoming: Member[]) {
    memberDirectory.current = incoming
    setMembers((current) => {
      // Poll and IM may return the same members in different orders. Keep the
      // existing rows in place and append new members where pending rows appear.
      const remaining = new Map(incoming.map((member) => [member.uid, member]))
      const ordered: Member[] = []
      for (const member of current) {
        const updated = remaining.get(member.uid)
        if (!updated) continue
        ordered.push(updated)
        remaining.delete(member.uid)
      }
      return ordered.concat([...remaining.values()])
    })
  }
  function selectMatchSong(song: Song) {
    if (matchingRef.current) return
    matchSongRef.current = song
    setMatchSong(song)
  }
  useEffect(() => {
    if (
      !matchSongRef.current &&
      current &&
      !auditioning &&
      (!roomRef.current || playbackRef.current?.song?.songId === current.id)
    )
      selectMatchSong(current)
  }, [current?.id, auditioning, roomPlayback?.song?.songBizId])
  useEffect(() => {
    let active = true
    const bizId = roomPlayback?.song?.songBizId
    if (room && bizId)
      api('multiSongInfo', { roomId: room.roomId, bizId })
        .then((body) => {
          if (active)
            setReaction({
              key: reactionKey,
              liked: body.data?.liked === true,
              count: Math.max(0, Number(body.data?.songInfo?.zanCnt) || 0),
            })
        })
        .catch(() => {
          if (active) setReaction({ key: reactionKey, liked: false, count: 0 })
        })
    return () => {
      active = false
    }
  }, [reactionKey])

  async function api(method: Method, args?: Record<string, unknown>) {
    const reply = await window.together.call({ method, args })
    if (!reply.ok)
      throw Object.assign(new Error(reply.error), {
        code: reply.code,
        deliveryUnknown: reply.deliveryUnknown,
      })
    return reply.data
  }
  async function act(label: string, task: () => Promise<void>) {
    if (actionLock.current) return
    actionLock.current = true
    setBusy(label)
    setError('')
    setNotice('')
    try {
      await task()
    } catch (e: any) {
      setError(e.message || t('party.actionFailed'))
    } finally {
      actionLock.current = false
      setBusy('')
    }
  }
  async function refreshAccount() {
    const body = await api('account').catch((e) => {
      if ([301, 302, 401].includes(e.code)) return {}
      throw e
    })
    const profile = body.data?.profile
    const nextUid = String(profile?.userId || '')
    const owner = nextUid || 'guest'
    if (queueOwner.current !== owner) {
      void matcher.current?.cancel().catch(() => {})
      if (roomRef.current) clearRoom(false)
      queueOwner.current = owner
      restorePersonalQueue(owner)
      matchSongRef.current = null
      setMatchSong(null)
      setAvailableRoom(null)
    }
    accountRef.current = profile || null
    setAccount(profile || null)
    return profile
  }
  useEffect(() => {
    positionRef.current = position
  }, [position])

  useEffect(() => {
    let active = true
    const uid = String(account?.userId || '')
    if (!uid) {
      setAvailableRoom(null)
      return
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    let checking = false
    const check = async () => {
      if (checking || roomRef.current || matchingRef.current) return
      checking = true
      clearTimeout(timer)
      const at = performance.now()
      const epoch = generation.current
      try {
        const body = await api('multiStatus')
        if (
          !active ||
          String(accountRef.current?.userId) !== uid ||
          epoch !== generation.current ||
          roomRef.current ||
          matchingRef.current
        )
          return
        let snapshot = roomFromStatus(body)
        // Duo rooms never appear on the multi endpoint, so probe the other one.
        if (!snapshot) {
          const duo = await api('duoStatus')
          if (
            !active ||
            String(accountRef.current?.userId) !== uid ||
            epoch !== generation.current ||
            roomRef.current ||
            matchingRef.current
          )
            return
          snapshot = roomFromDuoStatus(duo)
        }
        const sampledAt = (at + performance.now()) / 2
        if (snapshot?.roomId && snapshot.roomId === rememberedRoom(uid)) {
          attachRoom(snapshot, uid, 'unknown', sampledAt)
        } else {
          setAvailableRoom(snapshot ? parseSnapshot(snapshot, sampledAt) : null)
          rememberRoom(uid, null)
        }
      } catch (error: any) {
        if (active && epoch === generation.current && uid === String(accountRef.current?.userId)) {
          if (error.code === 488) {
            saveRoomId(null)
            setAvailableRoom(null)
          } else if (rememberedRoom(uid)) timer = setTimeout(check, 15000)
        }
      } finally {
        checking = false
      }
    }
    checkAvailableRoom.current = check
    void check()
    window.addEventListener('online', check)
    return () => {
      active = false
      checkAvailableRoom.current = null
      clearTimeout(timer)
      window.removeEventListener('online', check)
    }
  }, [account?.userId])
  async function resolveTrack(id: string, audition = false) {
    const [details, source] = await Promise.all([api('song', { ids: id }), api('stream', { id })])
    const stream = source.data?.[0]
    if (!stream?.url) throw new Error(t('party.thisAccountCannotPlayThisSong'))
    if (!audition && stream.freeTrialInfo && stream.freeTrialInfo !== 'null')
      throw new Error(t('party.onlyAPreviewIsAvailableForThisAccount'))
    if (!['https:', 'http:'].includes(new URL(stream.url).protocol))
      throw new Error(t('party.invalidAudioSource'))
    if (!details.songs?.[0]) throw new Error(t('party.songDetailsUnavailable'))
    return { song: toSong(details.songs[0]), url: stream.url }
  }
  useEffect(() => {
    syncPlayer.current = new RoomPlayer(
      audio.current!,
      resolveTrack,
      setCurrent,
      () => performance.now(),
      setAuditioning,
    )
    matcher.current = new RoomMatcher(
      api,
      {
        open: (id) => window.together.matchOpen(id),
        poll: (id) => window.together.matchPoll(id),
        close: (id) => window.together.matchClose(id),
      },
      (phase) => {
        matchingRef.current = phase !== null
        setMatchPhase(phase)
      },
      (snapshot) => {
        try {
          attachRoom(snapshot, '0', 'guest', performance.now())
        } catch (error: any) {
          setError(error.message)
        }
      },
      (error) => setError(error.message),
    )
    const unsubscribe = window.together.onTrace((trace) =>
      setTraces((items) => [trace, ...items].slice(0, 300)),
    )
    // Commands pushed over the room's channel land here the instant they happen.
    // The 2-second poll stays as the fallback for anything missed.
    const unsubscribeCommands = window.together.onRoomCommand((raw) => {
      const active = roomRef.current
      const machine = duoRoom.current
      if (!active?.duo || !machine) return
      if (!raw?.song) return
      const news = machine.push({
        playback: {
          song: raw.song,
          playing: raw.playing,
          progress: Math.max(0, raw.progress),
        },
        serverTime: raw.serverTime,
        clientSeq: raw.clientSeq,
        user: raw.user,
      })
      if (!news.command) return
      const cmd = news.command
      applyDuoCommand({
        song: cmd.playback.song,
        playing: cmd.playback.playing,
        progress: cmd.playback.progress,
        serverTime: cmd.serverTime,
      })
    })
    // Pulling out the headphones pauses this machine only. Telling the room would
    // stop the other person's music because someone unplugged a cable — an
    // accident on one side must not end the session for everyone.
    pauseLocallyRef.current = () => {
      outputPaused.current = true
      audio.current?.pause()
      void syncPlayer.current?.setListening(false)
      setPlaying(false)
    }
    const stopWatchingOutputs = watchOutputDevices(() => {
      pauseLocallyRef.current?.()
    })
    const unsubscribeMembers = window.together.onRoomMembers((update) => {
      const active = roomRef.current
      if (!active || (update.roomId && update.roomId !== active.roomId)) return
      if (update.version < memberVersionRef.current) return
      memberVersionRef.current = update.version
      updateDirectory(update.members)
      if (update.onlineCount !== null) setOnlineCount(update.onlineCount)
      setMemberError(null)
    })
    let active = true
    let retry: ReturnType<typeof setTimeout> | undefined
    let accountPending = false
    const checkAccount = async () => {
      if (accountPending || accountRef.current) return
      accountPending = true
      clearTimeout(retry)
      try {
        await refreshAccount()
        window.removeEventListener('online', checkAccount)
      } catch (e: any) {
        if (active) {
          setError(e.message)
          retry = setTimeout(checkAccount, 15000)
        }
      } finally {
        accountPending = false
      }
    }
    window.addEventListener('online', checkAccount)
    void checkAccount()
    return () => {
      active = false
      clearTimeout(retry)
      window.removeEventListener('online', checkAccount)
      generation.current++
      void matcher.current?.cancel().catch(() => {})
      transition.current?.pause()
      syncPlayer.current?.reset()
      unsubscribe()
      unsubscribeMembers()
      unsubscribeCommands()
      stopWatchingOutputs()
    }
  }, [])
  useEffect(() => {
    if (!qr) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const check = async () => {
      try {
        const body = await api('qrCheck', { key: qr.key })
        if (stopped) return
        if (body.code === 803) {
          setQrStatus({ phase: 'confirmed' })
          try {
            if (!(await refreshAccount()))
              throw new Error(t('party.couldntLoadYourAccountPleaseScanTheCode'))
            if (!stopped) setNotice(t('party.signedInYouCanNowJoinARoom'))
          } catch (error) {
            if (!stopped) setQrStatus({ phase: 'error', message: (error as Error).message })
          } finally {
            if (!stopped) setQr(null)
          }
          return
        }
        if (body.code === 800) {
          setQr(null)
          setQrStatus({ phase: 'expired' })
          return
        }
        setQrStatus({ phase: body.code === 802 ? 'scanned' : 'waiting' })
      } catch (e: any) {
        if (!stopped) setQrStatus({ phase: 'error', message: e.message })
      }
      if (!stopped) timer = setTimeout(check, 2500)
    }
    timer = setTimeout(check, 2000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [qr])
  useEffect(() => {
    if (audio.current) audio.current.volume = volume
  }, [volume])
  useEffect(() => {
    function suspend() {
      disconnected.current = true
      if (!roomRef.current) return
      generation.current++
      transition.current?.pause()
      pollInFlight.current = membersInFlight.current = null
      playbackRef.current = null
      syncPlayer.current?.suspend()
      setHealth(t('party.connectionPausedSyncWillResumeWhenReconnected'))
    }
    async function resume() {
      disconnected.current = false
      if (!roomRef.current) return
      generation.current++
      pollInFlight.current = membersInFlight.current = null
      playbackRef.current = null
      syncPlayer.current?.suspend()
      interval.current = 5000
      setHealth(t('party.checkingTheRoomAndResumingSync'))
      await refreshMembers()
      if (roomRef.current) await observe()
      transition.current?.resume()
    }
    const stop = window.together.onLifecycle((state) => {
      if (state === 'suspend') suspend()
      else resume()
    })
    window.addEventListener('offline', suspend)
    window.addEventListener('online', resume)
    return () => {
      stop()
      window.removeEventListener('offline', suspend)
      window.removeEventListener('online', resume)
    }
  }, [])

  function saveRoomId(roomId: string | null) {
    try {
      rememberRoom(String(accountRef.current?.userId || ''), roomId)
    } catch {
      setError(t('party.couldntSaveThisRoomOnThisDevice'))
    }
  }
  function detachRoom(forget = true) {
    duoRoom.current = null
    if (forget && roomRef.current) saveRoomId(null)
    transition.current?.pause()
    generation.current++
    localPlayEpoch.current++
    roomRef.current = null
    setRoom(null)
    void window.together.leaveImChatroom().catch(() => {})
    playbackRef.current = null
    setRoomPlayback(null)
    setMembers([])
    setMemberError(null)
    memberVersionRef.current = 0
    setOnlineCount(null)
    audioFailure.current = null
  }
  function clearRoom(forget = true) {
    detachRoom(forget)
    setDuoStats(null)
    duoStatsAt.current = -60_000
    syncPlayer.current?.reset()
    localPlayingId.current = ''
    setCurrent(selectedPersonalSong())
    setPosition(0)
    audio.current?.removeAttribute('src')
    audio.current?.load()
  }
  function applyPlayback(value: any, sampledAt: number, epoch: number) {
    if (epoch !== generation.current) return
    const next = parseRoomPlayback(value, sampledAt)
    if (!next || !shouldAccept(playbackRef.current, next)) return
    playbackRef.current = next
    setRoomPlayback(next)
    if (!next.song && !syncPlayer.current?.auditioning) setPosition(0)
    transition.current?.changed()
    const key = `${next.song?.songId}:${next.song?.songBizId}`
    const failed = audioFailure.current
    if (failed?.song === key && performance.now() < failed.until) return
    syncPlayer.current?.apply(next).catch((e) => {
      if (
        epoch === generation.current &&
        playbackRef.current?.song?.songBizId === next.song?.songBizId
      ) {
        audioFailure.current = { song: key, until: performance.now() + 30000 }
        setError(e.message)
      }
    })
  }
  function applySnapshot(value: any, sampledAt: number, epoch: number) {
    if (epoch !== generation.current) return
    const snapshot = parseSnapshot(value, sampledAt)
    if (snapshot.roomId !== roomRef.current?.roomId)
      throw new Error(t('party.yourAccountHasSwitchedRoomsLeaveThisRoom'))
    applyMembers(snapshot)

    applyPlayback(value.roomPlaySongInfo, sampledAt, epoch)
  }
  function applyMembers(snapshot: import('../../shared/types').RoomSnapshot) {
    if (snapshot.membersKnown) {
      updateDirectory(snapshot.members)
      setMemberError(null)
    } else setMemberError({})
    if (snapshot.onlineCount !== null) setOnlineCount(snapshot.onlineCount)
    if (roomRef.current) {
      const previous = roomRef.current
      const previousChat = previous.chatRoomId
      const next = {
        ...previous,
        creatorUid: snapshot.creatorUid ?? previous.creatorUid,
        creatorName:
          snapshot.creatorName ??
          (snapshot.creatorUid && snapshot.creatorUid !== previous.creatorUid
            ? undefined
            : previous.creatorName),
        tags: snapshot.tags ?? previous.tags,
        chatRoomId: snapshot.chatRoomId || previousChat,
        roomBizType: snapshot.roomBizType ?? previous.roomBizType,
      }
      roomRef.current = next
      setRoom(next)
      if (next.chatRoomId && next.chatRoomId !== previousChat)
        void window.together.joinImChatroom(next.chatRoomId).catch(() => {})
    }
  }
  async function refreshRoomOverview() {
    const target = roomRef.current
    if (!target) return checkAvailableRoom.current?.()
    const memberUid = accountRef.current?.userId
    if (target.tags !== undefined && (target.creatorName || !memberUid)) return
    const epoch = generation.current
    const [tags, preview] = await Promise.all([
      target.tags === undefined
        ? api('multiQueue', { roomId: target.roomId })
            .then((body) => parseRoomTags(body.data?.roomTagList) ?? [])
            .catch(() => undefined)
        : undefined,
      !target.creatorName && memberUid
        ? api('multiPreview', { roomId: target.roomId, inviterUid: String(memberUid) })
            .then((body) => body.data)
            .catch(() => undefined)
        : undefined,
    ])
    const active = roomRef.current
    if (active?.roomId !== target.roomId || epoch !== generation.current) return
    const creator = parsePreviewCreator(preview, active.creatorUid)
    const next = {
      ...active,
      tags: active.tags ?? tags,
      creatorUid: active.creatorUid ?? creator.creatorUid,
      creatorName: active.creatorName ?? creator.creatorName,
    }
    if (
      next.tags === active.tags &&
      next.creatorUid === active.creatorUid &&
      next.creatorName === active.creatorName
    )
      return
    if (roomRef.current?.roomId !== next.roomId) duoStatsAt.current = -60_000
    roomRef.current = next
    setRoom(next)
  }
  async function refreshMembers() {
    if (disconnected.current) return
    if (membersInFlight.current) return membersInFlight.current
    const target = roomRef.current
    const epoch = generation.current
    if (!target) return
    const task = (async () => {
      try {
        const at = performance.now()
        const status = await api('multiStatus')
        let snapshot = roomFromStatus(status)
        // A duo room answers nothing on the multi endpoint, so ask the other one.
        let duoBody: any = null
        if (!snapshot) {
          duoBody = await api('duoStatus')
          if (epoch !== generation.current) return
          snapshot = roomFromDuoStatus(duoBody)
        }
        if (epoch !== generation.current) return
        if (!snapshot || snapshot.roomId !== target.roomId) {
          if (leavingEpoch.current === epoch) return
          const available = snapshot ? parseSnapshot(snapshot, performance.now()) : null
          clearRoom()
          setAvailableRoom(available)
          setNotice(t('party.yourAccountHasLeftOrSwitchedRooms'))
          return
        }
        // Duo rooms keep playback on the playlist endpoint, not in the status body.
        if (duoBody) {
          try {
            const playlist = await api('duoPlaylist', { roomId: snapshot.roomId })
            if (epoch !== generation.current) return
            await fetchDuoDurations(api, playlist, duoDurations.current, duoTracks.current)

            // The room's bookkeeping is a pure state machine (see duo-room.ts).
            // It decides what in this answer is news; everything else is ignored,
            // which is what stops a poll from undoing a command in flight.
            const received = Date.now()
            // Statistics change slowly; refresh at most once a minute.
            if (performance.now() - duoStatsAt.current > 60_000) {
              duoStatsAt.current = performance.now()
              const ids = (snapshot.multiRoomInfoDTO?.roomUsers ?? [])
                .map((u: any) => String(u?.userId ?? ''))
                .filter(Boolean)
              if (ids.length)
                void api('duoStats', {
                  roomId: String(snapshot.roomId),
                  roomUserIds: JSON.stringify(ids),
                })
                  .then((body: any) => {
                    const d = body?.data
                    if (!d) return
                    setDuoStats({
                      totalSeconds: Number(d.totalConnectionTime) || 0,
                      currentSeconds: Number(d.currentConnectionTime) || 0,
                      listenCount: Number(d.listenCount) || 0,
                      firstListen: typeof d.createTime === 'string' ? d.createTime : '',
                    })
                  })
                  .catch(() => {})
            }
            const news = duoRoom.current?.read(playlist?.data, received)
            const order = ids(playlist?.data?.playlist?.displayList?.result)
            if (typeof playlist?.data?.playlist?.playMode === 'string')
              duoPlayMode.current = playlist.data.playlist.playMode
            duoOrder.current = order
            // Use whatever the room is playing now, not only the track of a new
            // command: an empty `news` used to make this fall back to order[0],
            // which reset "next" to the first track on every poll.
            const nowPlaying =
              news?.command?.playback.song ?? duoRoom.current?.known?.song
            duoNextSongId.current = nextInOrder(order, nowPlaying)
            setDuoQueue(buildDuoQueue(order, duoTracks.current, duoDurations.current))

            if (news?.command) {
              const cmd = news.command
              applyDuoCommand({
                song: cmd.playback.song,
                playing: cmd.playback.playing,
                progress: cmd.playback.progress,
                serverTime: cmd.serverTime,
              })
            }

            // Bring a stalled local player back when the room says PLAY. This
            // only touches play/pause: the position is authoritative locally
            // between commands, so never re-seek from a poll.
            const known = duoRoom.current?.known
            if (known && !syncPlayer.current?.auditioning && !outputPaused.current) {
              const shouldPlay = known.playing
              const isPaused = audio.current?.paused ?? true
              if (shouldPlay === isPaused) await syncPlayer.current?.setListening(shouldPlay)
            }
          } catch {
            /* Keep the room visible even if the playlist round-trip fails. */
          }
        }
        applySnapshot(snapshot, (at + performance.now()) / 2, epoch)
      } catch (e: any) {
        if (epoch === generation.current) setMemberError({ detail: e.message })
      }
    })()
    membersInFlight.current = task
    try {
      await task
    } finally {
      if (membersInFlight.current === task) membersInFlight.current = null
    }
  }
  useEffect(() => {
    if (!room) return
    const watcher = new RoomTransition(() => playbackRef.current, refreshMembers)
    transition.current = watcher
    watcher.changed()
    return () => {
      watcher.pause()
      if (transition.current === watcher) transition.current = null
    }
  }, [room?.roomId])
  useEffect(() => {
    if (!room) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      await refreshMembers()
      if (!stopped) timer = setTimeout(tick, 10000)
    }
    timer = setTimeout(tick, 10000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [room?.roomId])
  async function observe() {
    if (disconnected.current) return
    if (pollInFlight.current) return pollInFlight.current
    const target = roomRef.current
    const epoch = generation.current
    if (!target) return
    const task = (async () => {
      const started = performance.now()
      try {
        const body = await api('multiHeartbeat', { roomId: target.roomId })
        if (epoch !== generation.current) return
        interval.current = heartbeatInterval(body.data?.heartBeatDuration)
        applyPlayback(body.data?.roomPlaySongInfo, (started + performance.now()) / 2, epoch)

        setHealth(
          t('room.lastSync', {
            time: new Date().toLocaleTimeString(getUiLanguage()),
            seconds: Math.round(interval.current / 1000),
          }),
        )
      } catch (e: any) {
        if (epoch !== generation.current) return
        if (e.code === 488) {
          if (leavingEpoch.current === epoch) return
          clearRoom()
          setError(t('party.thisRoomHasExpiredPleaseRejoin'))
        } else {
          interval.current = Math.min(interval.current * 2, 60000)
          setHealth(t('party.reconnecting', { message: e.message }))
          // A failed read says nothing about whether the room is playing. Pausing
          // here made every transient network hiccup look like the room stopping,
          // and the position kept advancing underneath. Keep playing and let the
          // next successful read correct us.
        }
      }
    })()
    pollInFlight.current = task
    try {
      await task
    } finally {
      if (pollInFlight.current === task) pollInFlight.current = null
    }
  }
  useEffect(() => {
    if (!room) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      await observe()
      if (!stopped) timer = setTimeout(tick, interval.current)
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [room?.roomId])

  function attachRoom(value: any, inviterUid: string, role: Room['role'], sampledAt: number) {
    const snapshot = parseSnapshot(value, sampledAt)
    generation.current++
    localPlayEpoch.current++
    localPlayingId.current = ''
    syncPlayer.current?.reset()
    interval.current = 5000
    memberVersionRef.current = 0
    audioFailure.current = null
    playbackRef.current = null
    setRoomPlayback(null)
    const selfUid = accountRef.current?.userId ? String(accountRef.current.userId) : undefined
    const creatorUid = snapshot.creatorUid ?? (role === 'host' ? selfUid : undefined)
    const next = {
      roomId: snapshot.roomId,
      inviterUid,
      role,
      creatorUid,
      creatorName:
        snapshot.creatorName ??
        (creatorUid && creatorUid === selfUid ? accountRef.current?.nickname : undefined),
      tags: snapshot.tags,
      chatRoomId: snapshot.chatRoomId,
      roomBizType: snapshot.roomBizType,
      duo: value?.__duo === true,
    }
    // The reference client treats a gap under 2s as ordinary jitter.
    if (syncPlayer.current) syncPlayer.current.driftTolerance = 2
    duoRoom.current = next.duo
      ? new TogetherRoom({
          id: next.roomId,
          creator: String(creatorUid ?? ''),
          me: String(accountRef.current?.userId ?? ''),
        })
      : null
    setAvailableRoom(null)
    roomRef.current = next
    saveRoomId(next.roomId)
    setRoom(next)
    if (snapshot.chatRoomId)
      void window.together.joinImChatroom(snapshot.chatRoomId).catch(() => {})
    applySnapshot(value, sampledAt, generation.current)
    setNotice(t('party.joinedTheRoomSongsWillSyncAutomatically'))
  }
  async function ensureNotInRoom() {
    if (roomRef.current) throw new Error(t('party.leaveYourCurrentRoomFirst'))
    const status = await api('multiStatus')
    if (status.data?.multiLtRoomSnapshot?.roomId) {
      setAvailableRoom(parseSnapshot(status.data.multiLtRoomSnapshot, performance.now()))
      throw new Error(t('party.yourAccountIsAlreadyInARoomRejoin'))
    }
    setAvailableRoom(null)
  }
  async function createRoom() {
    if (matchingRef.current) throw new Error(t('common.cancelMatchingFirst'))
    const song = matchSongRef.current
    if (!song || !/^[1-9]\d*$/.test(song.id))
      throw new Error(t('common.chooseASongForMatchingFirst'))
    const publicRoom = allowStrangerMatch
    await ensureNotInRoom()
    const at = performance.now()
    const body = await api('multiCreate', { songId: song.id, allowStrangerMatch: publicRoom })
    attachRoom(
      body.data?.multiLtRoomSnapshot,
      String(account.userId),
      'host',
      (at + performance.now()) / 2,
    )
  }
  async function inspectInvite(link: string) {
    const invite = parseInvitation(link)
    const body = await api('multiPreview', { roomId: invite.roomId, inviterUid: invite.inviterUid })
    setPreview({ ...invite, ...body.data })
  }
  async function joinRoom(link: string) {
    if (matchingRef.current) throw new Error(t('common.cancelMatchingFirst'))
    const invite = parseInvitation(link)
    await ensureNotInRoom()
    const at = performance.now()
    const body = await api('multiJoin', { roomId: invite.roomId, inviterUid: invite.inviterUid })
    attachRoom(
      body.data?.multiLtRoomSnapshot,
      invite.inviterUid,
      'guest',
      (at + performance.now()) / 2,
    )
  }
  async function restoreRoom() {
    if (matchingRef.current) throw new Error(t('common.cancelMatchingFirst'))
    const at = performance.now()
    const body = await api('multiStatus')
    // Multi-match first; classic two-person rooms answer on the duo endpoint.
    const snapshot =
      roomFromStatus(body) ?? roomFromDuoStatus(await api('duoStatus'))
    if (!snapshot) {
      setAvailableRoom(null)
      saveRoomId(null)
      throw new Error(t('party.thisAccountIsNotInARoom'))
    }
    if (availableRoom && snapshot.roomId !== availableRoom.roomId) {
      setAvailableRoom(parseSnapshot(snapshot, performance.now()))
      throw new Error(t('common.yourRoomHasChangedCheckTheCurrentRoom'))
    }
    attachRoom(snapshot, String(account.userId), 'unknown', (at + performance.now()) / 2)
  }
  async function leaveAvailableRoom(roomId: string) {
    const uid = accountRef.current?.userId
    const epoch = generation.current
    const canLeave = () =>
      uid &&
      uid === accountRef.current?.userId &&
      epoch === generation.current &&
      !roomRef.current &&
      !matchingRef.current
    if (!canLeave()) throw new Error(t('common.theRoomChangedOpenListenTogetherAgain'))
    const snapshot = roomFromStatus(await api('multiStatus'))
    if (!canLeave()) throw new Error(t('common.theRoomChangedOpenListenTogetherAgain'))
    if (snapshot && snapshot.roomId !== roomId) {
      setAvailableRoom(parseSnapshot(snapshot, performance.now()))
      throw new Error(t('common.yourRoomHasChangedCheckTheCurrentRoom'))
    }
    if (snapshot) await api('multiLeave', { roomId })
    if (canLeave()) {
      generation.current++
      setAvailableRoom(null)
      saveRoomId(null)
      setNotice(t('party.leftTheRoom'))
    }
  }
  async function continueWithRoomQueue(
    lists: Awaited<ReturnType<typeof loadRoomQueueHandoff>>,
    initialSong: RoomPlayback['song'] | undefined,
  ) {
    const playback = playbackRef.current
    const { ids, index } = buildRoomQueueHandoff(lists, playback, initialSong)
    const player = audio.current!
    const { song, listening } = syncPlayer.current!.detachForLocal(playback?.song ?? null)
    const reuse = song && !player.error
    const progress = reuse
      ? player.currentTime * 1000
      : playback?.song
        ? targetPosition(playback, performance.now())
        : 0
    const metadata =
      song || [...lists.waiting, ...lists.played].find((row) => row.songId === ids[index])?.track
    detachRoom()
    selectPersonalTrack(ids, index, metadata)
    refreshedSource.current = ''
    setPosition(progress)
    if (reuse) localPlayingId.current = song.id
    else {
      player.pause()
      player.removeAttribute('src')
      player.load()
    }
    try {
      if (reuse && listening && player.ended) await nextLocal(1, true)
      else if (reuse && listening && player.paused) await player.play()
      else if (!reuse && playback?.song) await playLocal(playback.song.songId, progress, listening)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  async function leaveRoom(continueLocally = true) {
    const target = roomRef.current
    if (!target) return
    const epoch = generation.current
    const sameRoom = () => epoch === generation.current && roomRef.current?.roomId === target.roomId
    if (leavingEpoch.current === epoch) throw new Error(t('party.alreadyLeavingThisRoom'))
    leavingEpoch.current = epoch
    try {
      const initialPlayback = playbackRef.current
      const lists = continueLocally
        ? await loadRoomQueueHandoff(api, target.roomId, sameRoom)
        : null
      if (!sameRoom()) return
      await api('multiLeave', { roomId: target.roomId })
      if (!sameRoom()) return
      if (lists) await continueWithRoomQueue(lists, initialPlayback?.song)
      else clearRoom()
    } finally {
      if (leavingEpoch.current === epoch) leavingEpoch.current = null
    }
    setNotice(t('party.leftGroupRoom'))
  }
  async function matchRoom() {
    const song = matchSongRef.current
    if (!song) throw new Error(t('common.chooseASongForMatchingFirst'))
    if (matchingRef.current) return
    await ensureNotInRoom()
    await matcher.current?.start(song.id)
  }
  async function cancelMatch() {
    await matcher.current?.cancel()
    setNotice(t('party.matchingCanceled'))
  }
  async function rematchRoom() {
    const song = matchSongRef.current
    if (!song) throw new Error(t('common.chooseASongForMatchingFirst'))
    if (matchingRef.current) return
    const target = roomRef.current
    if (!target) return matchRoom()
    await api('multiRematchLeave', { roomId: target.roomId })
    clearRoom()
    await matcher.current?.start(song.id)
  }
  function captureRoomSong(): RoomSongCapture | null {
    const target = roomRef.current,
      song = playbackRef.current?.song,
      uid = String(accountRef.current?.userId || '')
    if (!target || !song || syncPlayer.current?.auditioning || current?.id !== song.songId || !uid)
      return null
    return {
      roomId: target.roomId,
      songId: song.songId,
      bizId: song.songBizId,
      uid,
      epoch: generation.current,
    }
  }
  async function redHeartRoomSong(target: RoomSongCapture) {
    if (
      target.epoch !== generation.current ||
      target.uid !== String(accountRef.current?.userId || '') ||
      target.roomId !== roomRef.current?.roomId ||
      target.songId !== playbackRef.current?.song?.songId ||
      target.bizId !== playbackRef.current?.song?.songBizId
    )
      return
    await api('multiRedHeart', {
      roomId: target.roomId,
      songId: target.songId,
      bizId: target.bizId,
    })
  }
  /**
   * Applies one room command to the local player. Used both by the 2-second poll
   * and by the room's push channel, so the two paths cannot disagree.
   */
  function applyDuoCommand(cmd: {
    song: string
    playing: boolean
    progress: number
    serverTime: number
  }) {
    const current = playbackRef.current
    // While the guard is up, the listener's own drag is the truth: keep the
    // position and only follow a real track change.
    const held = performance.now() - seekGuard.current < 2500
    const sameTrack = current?.song?.songId === cmd.song
    // `progress` is where the song was when the command was issued, not where it
    // is now. Extrapolate from the server's own stamp, exactly as the reference
    // client does, or every delivery rewinds the rail by the delivery delay.
    const trusted =
      cmd.serverTime > 1_000_000_000_000 && Math.abs(Date.now() - cmd.serverTime) < 600_000
    const elapsed = trusted ? Math.max(0, Date.now() - cmd.serverTime) : 0
    const live = cmd.progress + (cmd.playing ? elapsed : 0)
    const progress = held && sameTrack ? (current?.playedTime ?? live) : live
    const duration = duoDurations.current.get(cmd.song) ?? 0
    // The version is the server's stamp and always moves forward. Reusing an older
    // one while the seek guard is up made the next real command look stale, so a
    // track switch was silently rejected and the local player kept the old song.
    applyPlayback(
      {
        playSong: { songId: cmd.song, songBizId: cmd.song },
        version: cmd.serverTime,
        playedTime: progress,
        songDuration: duration,
        forceSync: false,
        waitSongCount: 0,
      },
      performance.now(),
      generation.current,
    )
    void syncPlayer.current?.setListening(cmd.playing)
  }

  async function playSong(song: Song, collectionIds?: string[]) {
    if (roomRef.current) {
      const room = roomRef.current
      const epoch = generation.current
      const at = performance.now()
      // Duo rooms have no recommendation queue: the host switches the shared
      // track with a GOTO command, everyone else just follows.
      if (room.duo) {
        const selfUid = accountRef.current?.userId ? String(accountRef.current.userId) : ''
        const isHost = !room.creatorUid || room.creatorUid === selfUid
        if (!isHost)
          throw new Error(t('party.onlyTheHostCanChangeTheTrackHere'))
        // Starting a playlist replaces the room's shared list; the state machine
        // reports the list first and the track change right after, which is the
        // order the official client uses.
        if (collectionIds && collectionIds.length > 1) {
          duoOrder.current = collectionIds.map(String)
          duoNextSongId.current = nextInOrder(duoOrder.current, song.id)
        }
        await sendDuoCommand('GOTO', {
          targetSongId: song.id,
          playStatus: 'PLAY',
          progress: 0,
        })
        if (epoch !== generation.current) return
        if (playbackRef.current) {
          const next = {
            ...playbackRef.current,
            song: { songId: song.id, songBizId: song.id, songRcmdUid: '0' },
            playedTime: 0,
            sampledAt: performance.now(),
            duration: song.duration || playbackRef.current.duration,
          }
          playbackRef.current = next
          setRoomPlayback(next)
        }
        setNotice(t('party.theRoomSwitchedTo', { name: song.name }))
        await observe()
        return
      }
      const body = await api('multiAdd', { roomId: room.roomId, songId: song.id })
      if (epoch !== generation.current) return
      applyPlayback(body.data?.roomSongInfo, (at + performance.now()) / 2, epoch)
      setNotice(t('party.recommendedToTheRoom', { name: song.name }))
      await observe()
      return
    }
    refreshedSource.current = ''
    const ids = collectionIds?.length ? [...collectionIds] : [song.id]
    if (!ids.includes(song.id)) ids.unshift(song.id)
    selectPersonalTrack(ids, ids.indexOf(song.id), song)
    await playLocal(song.id)
  }
  async function auditionSong(song: Song) {
    if (!roomRef.current) {
      await playSong(song)
      return
    }
    await syncPlayer.current?.audition(song.id)
  }
  async function stopAudition() {
    await syncPlayer.current?.returnToRoom()
  }
  async function playLocal(id: string, progress = 0, autoplay = true) {
    if (roomRef.current) return
    const epoch = ++localPlayEpoch.current
    const roomEpoch = generation.current
    audio.current?.pause()
    const track = await resolveTrack(id)
    if (epoch !== localPlayEpoch.current || roomEpoch !== generation.current || roomRef.current)
      return
    syncPlayer.current?.reset()
    const player = audio.current!
    player.src = track.url
    setCurrent(track.song)
    personalSaved.current = track.song
    persistQueue()
    localPlayingId.current = id
    setPosition(progress)
    if (progress > 0) {
      const seekWhenReady = () => {
        if (epoch === localPlayEpoch.current && !roomRef.current)
          player.currentTime = progress / 1000
      }
      player.addEventListener('loadedmetadata', seekWhenReady, { once: true })
    }
    if (autoplay) await player.play()
    else player.load()
  }
  async function nextLocal(direction: -1 | 1, automatic = false) {
    if (roomRef.current) return
    const q = queueRef.current
    const next = nextQueueIndex(q.ids.length, q.index, direction, q.mode, automatic)
    if (next === null) {
      if (automatic) setNotice(t('party.reachedTheEndOfYourQueue'))
      return
    }
    await playQueueIndex(next)
  }
  async function playQueueIndex(index: number) {
    if (roomRef.current || index < 0 || index >= queueRef.current.ids.length) return
    selectPersonalTrack(queueRef.current.ids, index)
    refreshedSource.current = ''
    await playLocal(queueRef.current.ids[index])
  }
  function changeRepeat(mode: RepeatMode) {
    queueRef.current.mode = mode
    setRepeatMode(mode)
  }
  function persistQueue() {
    const { ids, index } = queueRef.current
    try {
      savePersonalQueue(queueOwner.current, { ids, index, song: personalSaved.current })
    } catch {
      setError(t('party.couldntSaveYourQueueOnThisDevice'))
    }
  }
  function selectedPersonalSong() {
    const id = queueRef.current.ids[queueRef.current.index]
    return personalSaved.current || (id ? toSong({ id, name: t('music.songId', { id }) }) : null)
  }
  function selectPersonalTrack(ids: string[], index: number, song?: Song) {
    queueRef.current = { ...queueRef.current, ids, index }
    setPersonalQueue(ids)
    setPersonalIndex(index)
    if (song || personalSaved.current?.id !== ids[index]) personalSaved.current = song || null
    localPlayingId.current = ''
    setCurrent(selectedPersonalSong())
    setPosition(0)
    persistQueue()
  }
  function restorePersonalQueue(uid: string) {
    localPlayEpoch.current++
    const saved = uid ? readPersonalQueue(uid) : { ids: [], index: -1, song: null }
    const id = saved.ids[saved.index]
    queueRef.current = { ...queueRef.current, ids: saved.ids, index: saved.index }
    setPersonalQueue(saved.ids)
    setPersonalIndex(saved.index)
    personalSaved.current = saved.song
    if (!roomRef.current) {
      audio.current?.pause()
      audio.current?.removeAttribute('src')
      audio.current?.load()
      setCurrent(selectedPersonalSong())
      setPosition(0)
      localPlayingId.current = ''
      refreshedSource.current = ''
    }
    if (id && !saved.song) {
      void api('song', { ids: id })
        .then((body) => {
          if (
            saved.ids !== queueRef.current.ids ||
            saved.index !== queueRef.current.index ||
            uid !== queueOwner.current ||
            String(body.songs?.[0]?.id) !== id
          )
            return
          personalSaved.current = toSong(body.songs[0])
          if (!roomRef.current) setCurrent(personalSaved.current)
          persistQueue()
        })
        .catch(() => {})
    }
  }
  function clearPersonalQueue() {
    restorePersonalQueue('')
    persistQueue()
  }

  async function nextSong() {
    if (syncPlayer.current?.auditioning) {
      await stopAudition()
      return
    }
    const target = roomRef.current
    const song = playbackRef.current?.song
    if (!target || !song) return
    // Duo rooms advance with the official NEXT command: the room resolves the
    // destination from its own shared list.
    if (target.duo) {
      await sendDuoCommand('NEXT')
      setNotice(t('party.theRoomAcceptedYourSkipRequest'))
      await observe()
      return
    }
    const epoch = generation.current
    const at = performance.now()
    const body = await api('multiNext', {
      roomId: target.roomId,
      songId: song.songId,
      bizId: song.songBizId,
    })
    if (epoch !== generation.current) return
    applyPlayback(body.data?.roomSongInfo, (at + performance.now()) / 2, epoch)
    setNotice(t('party.theRoomAcceptedYourSkipRequest'))
    await observe()
  }
  /** Steps to the previous track in a duo room, through the room's own command. */
  async function previousSong() {
    const target = roomRef.current
    if (!target?.duo) return
    if (!playbackRef.current?.song?.songId) return
    await sendDuoCommand('PREVIOUS')
    setNotice(t('party.theRoomAcceptedYourSkipRequest'))
    await observe()
  }
  async function recommendOperation(method: 'multiRemove' | 'multiUp', entry: RoomQueueEntry) {
    const target = roomRef.current,
      epoch = generation.current
    if (!target) throw new Error(t('party.joinARoomFirst'))
    // Duo rooms share the host's playlist; there is no per-listener queue to vote on.
    if (target.duo) throw new Error(t('party.duoRoomsHaveNoSharedQueue'))
    await api(method, { roomId: target.roomId, songId: entry.songId, bizId: entry.songBizId })
    if (epoch !== generation.current) return
    setQueueRevision((value) => value + 1)
    setNotice(
      method === 'multiRemove'
        ? t('party.recommendationRemoved')
        : t('party.upvotedTheRoomWillUpdateTheQueueOrder'),
    )
    await observe()
  }
  async function likeRoomSong() {
    const target = roomRef.current,
      song = playbackRef.current?.song,
      epoch = generation.current
    if (
      !target ||
      !song ||
      syncPlayer.current?.auditioning ||
      !reactionReady ||
      target.roomId !== room?.roomId ||
      song.songBizId !== roomPlayback?.song?.songBizId
    )
      return
    // Multi-match rooms carry a shared like counter; duo rooms do not.
    if (target.duo) throw new Error(t('party.duoRoomsHaveNoSharedQueue'))
    const countBeforeLike = Math.max(roomReaction.count, playbackRef.current?.likeCount || 0)
    await api('multiLike', { roomId: target.roomId, songId: song.songId, bizId: song.songBizId })
    if (epoch !== generation.current || playbackRef.current?.song?.songBizId !== song.songBizId)
      return
    setReaction((value) => ({
      key: reactionKey,
      liked: true,
      count: Math.max(
        countBeforeLike + 1,
        value.key === reactionKey ? value.count : 0,
        playbackRef.current?.likeCount || 0,
      ),
    }))
    setQueueRevision((value) => value + 1)
    await observe()
  }
  async function togglePlay() {
    if (syncPlayer.current?.auditioning) {
      await stopAudition()
      return
    }
    if (!current) return
    if (roomRef.current) {
      // Duo rooms broadcast the change so the other end follows.
      if (roomRef.current.duo) {
        const resuming = audio.current!.paused
        await sendDuoCommand(resuming ? 'PLAY' : 'PAUSE', {
          playStatus: resuming ? 'PLAY' : 'PAUSE',
          progress: audio.current!.currentTime * 1000,
        })
        if (resuming) await syncPlayer.current?.setListening(true)
        else await syncPlayer.current?.setListening(false)
        return
      }
      await syncPlayer.current?.setListening(audio.current!.paused)
      return
    }
    if (audio.current!.paused) {
      if (!localPlayingId.current || audio.current!.error) await playLocal(current.id, position)
      else await audio.current!.play()
    } else audio.current!.pause()
  }
  /**
   * Reports what plays here to the room. The state machine decides which report
   * is due — a track switch, a pause, or a position change — and remembers the
   * sequence number so the room's own echo is not mistaken for news.
   */
  async function reportDuo(
    next: { playing: boolean; progress: number; song?: string },
    seek = false,
  ) {
    const room = roomRef.current
    const machine = duoRoom.current
    if (!room || !room.duo || !machine) return false
    const song = next.song ?? playbackRef.current?.song?.songId
    if (!song) return false
    const selfUid = accountRef.current?.userId ? String(accountRef.current.userId) : ''
    const peer = memberDirectory.current.find((m) => m.uid && m.uid !== selfUid)
    const reports = machine.report(
      { song: String(song), playing: next.playing, progress: Math.max(0, Math.round(next.progress)) },
      seek,
      duoOrder.current,
      duoPlayMode.current,
    )
    for (const report of reports) {
      if (report.path.endsWith('/play/command/report')) {
        // The bridge wraps this in commandInfo itself, so unwrap the report's
        // own envelope and hand it the plain fields.
        const info = JSON.parse(String(report.body.commandInfo))
        // The bridge validates every argument as a non-empty string.
        await api('duoCommand', {
          roomId: String(report.body.roomId),
          commandType: String(info.commandType),
          targetSongId: String(info.targetSongId),
          formerSongId: String(info.formerSongId ?? '-1'),
          clientSeq: String(info.clientSeq),
          playStatus: String(info.playStatus),
          progress: String(info.progress ?? 0),
          ...(peer?.uid ? { anotherUid: String(peer.uid) } : {}),
        })
      } else if (report.path.endsWith('/sync/list/command/report')) {
        const param = JSON.parse(String(report.body.playlistParam))
        await api('duoSyncList', {
          roomId: String(report.body.roomId),
          commandType: String(param.commandType),
          userId: String(selfUid),
          version: String(param.version?.[0]?.version ?? 1),
          displayList: param.displayList,
          randomList: param.randomList,
        })
      }
    }
    return true
  }

  /** Convenience wrappers for the three things a listener can do. */
  async function sendDuoCommand(
    commandType: 'PLAY' | 'PAUSE' | 'GOTO' | 'seek' | 'NEXT' | 'PREVIOUS',
    extra?: { progress?: number; targetSongId?: string; playStatus?: 'PLAY' | 'PAUSE' },
  ) {
    if (!roomRef.current?.duo) return false
    // Measured against the live room: only GOTO actually changes the track.
    // NEXT is accepted by the server but merely resets progress to 0, and
    // PREVIOUS behaves the same way — the official 2.9.7 client only uses them
    // for its listening-time statistics.
    if (commandType === 'NEXT' || commandType === 'PREVIOUS') {
      const order = duoOrder.current
      const current = playbackRef.current?.song?.songId
      if (!order.length || !current) return false
      const at = order.indexOf(String(current))
      const target =
        commandType === 'NEXT'
          ? order[at < 0 || at + 1 >= order.length ? 0 : at + 1]
          : order[at <= 0 ? order.length - 1 : at - 1]
      if (!target) return false
      return sendDuoCommand('GOTO', {
        targetSongId: target,
        playStatus: 'PLAY',
        progress: 0,
      })
    }
    const playing = (extra?.playStatus ?? (commandType === 'PAUSE' ? 'PAUSE' : 'PLAY')) === 'PLAY'
    const progress = extra?.progress ?? positionRef.current
    const machine = duoRoom.current
    // A track switch is a request the room must carry out; a seek is something
    // already done locally and only reported.
    if (commandType === 'GOTO' && extra?.targetSongId && machine) {
      const current = playbackRef.current?.song?.songId ?? extra.targetSongId
      const report = machine.requestGoto(String(extra.targetSongId), {
        song: String(current),
        playing,
        progress: Math.round(progress),
      })
      const info = JSON.parse(String(report.body.commandInfo))
      const selfUid = accountRef.current?.userId ? String(accountRef.current.userId) : ''
      const peer = memberDirectory.current.find((m) => m.uid && m.uid !== selfUid)
      await api('duoCommand', {
        roomId: String(report.body.roomId),
        commandType: String(info.commandType),
        targetSongId: String(info.targetSongId),
        formerSongId: String(info.formerSongId),
        clientSeq: String(info.clientSeq),
        playStatus: String(info.playStatus),
        progress: String(info.progress),
        ...(peer?.uid ? { anotherUid: String(peer.uid) } : {}),
      })
      return true
    }
    return reportDuo({ playing, progress, song: extra?.targetSongId }, commandType === 'seek')
  }

  async function pauseForMedia() {
    if (roomRef.current) {
      if (roomRef.current.duo) {
        await sendDuoCommand('PAUSE', {
          playStatus: 'PAUSE',
          progress: audio.current?.currentTime ? audio.current.currentTime * 1000 : 0,
        })
      }
      await syncPlayer.current?.setListening(false)
    } else audio.current?.pause()
  }
  async function seek(progress: number) {
    if (syncPlayer.current?.auditioning) {
      syncPlayer.current.seekAudition(progress)
      setPosition(audio.current!.currentTime * 1000)
      return
    }
    if (roomRef.current) {
      if (!roomRef.current.duo)
        throw new Error(t('party.playbackPositionIsControlledByTheRoom'))
      // Apply locally first: the drag must feel instant, and the round trip to
      // the room must not be able to paint an intermediate position.
      if (playbackRef.current) {
        const next = {
          ...playbackRef.current,
          playedTime: progress,
          sampledAt: performance.now(),
        }
        playbackRef.current = next
        setRoomPlayback(next)
      }
      if (current && audio.current) {
        audio.current.currentTime = progress / 1000
        setPosition(progress)
      }
      // Hold the local position for a moment. The answer that comes back still
      // describes the state before this drag, so applying it straight away is
      // what made the rail flicker.
      seekGuard.current = performance.now()
      await sendDuoCommand('seek', {
        progress,
        playStatus: audio.current?.paused ? 'PAUSE' : 'PLAY',
      })
      return
    }
    if (current) {
      audio.current!.currentTime = progress / 1000
      setPosition(progress)
    }
  }
  async function search(query: string) {
    if (!query.trim()) return
    if (/^\d+$/.test(query.trim())) {
      const data = await api('song', { ids: query.trim() })
      setSongs((data.songs || []).map(toSong))
    } else {
      const data = await api('search', { keywords: query.trim() })
      setSongs((data.result?.songs || []).map(toSong))
    }
    setSearched(true)
  }
  async function login() {
    const run = ++qrGeneration.current
    setQrStatus({ phase: 'waiting' })
    const code = await api('qrCreate')
    if (qrGeneration.current !== run) return
    setQr(code)
  }
  async function logout() {
    await matcher.current?.cancel()
    await api('logout')
    clearRoom(false)
    queueOwner.current = 'guest'
    restorePersonalQueue('guest')
    setAccount(null)
    accountRef.current = null
    matchSongRef.current = null
    setMatchSong(null)
    setAvailableRoom(null)
  }
  async function copyInvite() {
    await window.together.copy(
      invitation({ ...roomRef.current!, inviterUid: String(account.userId) }),
    )
    setNotice(t('party.roomInvitationLinkCopied'))
  }
  async function exportTrace() {
    if (await window.together.exportTrace()) setNotice(t('party.diagnosticLogExported'))
  }
  const audioEvents = {
    onTimeUpdate: () => setPosition(audio.current!.currentTime * 1000),
    onPlay: () => setPlaying(true),
    onPause: () => setPlaying(false),
    onEnded: () => {
      setPlaying(false)
      const room = roomRef.current
      if (room) {
        const previewEnded = syncPlayer.current?.auditioning
        syncPlayer.current?.ended().catch((e) => setError(e.message))
        if (!previewEnded) {
          // Duo rooms have no server-side autoplay: the host advances, guests follow.
          const selfUid = accountRef.current?.userId ? String(accountRef.current.userId) : ''
          const isHost = !room.creatorUid || room.creatorUid === selfUid
          if (room.duo && isHost) {
            sendDuoCommand('NEXT').catch((e) => setError(e.message))
          }
          transition.current?.ended()
        }
      } else nextLocal(1, true).catch((e) => setError(e.message))
    },
    onError: () => {
      if (roomRef.current) {
        if (syncPlayer.current?.auditioning) {
          setError(t('party.couldntLoadThePreviewReturningToTheRoom'))
          stopAudition().catch((e) => setError(e.message))
          return
        }
        setError(t('party.audioCouldntLoadOnThisDeviceTheRoom'))
        return
      }
      const id = localPlayingId.current
      if (id && refreshedSource.current !== id) {
        refreshedSource.current = id
        playLocal(id, (audio.current?.currentTime || 0) * 1000).catch((e) => setError(e.message))
      } else if (id) setError(t('party.couldntLoadAudioTryAgainOrChooseAnother'))
    },
  }
  return {
    api,
    personalQueue,
    personalIndex,
    repeatMode,
    changeRepeat,
    nextLocal,
    playQueueIndex,
    clearPersonalQueue,
    account,
    session,
    version,
    qr,
    qrStatus,
    cancelLogin: () => {
      qrGeneration.current++
      setQr(null)
    },
    error,
    setError,
    notice,
    setNotice,
    busy,
    room,
    availableRoom,
    refreshRoomOverview,
    leaveAvailableRoom,
    matchSong,
    setMatchSong: selectMatchSong,
    allowStrangerMatch,
    setAllowStrangerMatch,
    matching: matchPhase !== null,
    matchPhase,
    matchRoom,
    cancelMatch,
    rematchRoom,
    captureRoomSong,
    redHeartRoomSong,
    preview,
    inspectInvite,
    members,
    membersStatus: memberError?.detail
      ? t('party.couldntRefreshMembers', { detail: memberError.detail })
      : memberError
        ? t('party.memberDetailsArentAvailableYetTryAgainLater')
        : '',
    memberStatusError: memberError !== null,
    refreshMembers,
    onlineCount,
    roomPlayback,
    roomReaction,
    queueRevision,
    previousSong,
    /** Duo rooms: the shared playlist, read from sync/playlist/get. */
    duoQueue,
    duoStats,
    recommendOperation,
    likeRoomSong,
    songs,
    searched,
    current,
    position,
    playing,
    auditioning,
    volume,
    setVolume,
    health,
    traces,
    audio,
    audioEvents,
    act,
    playSong,
    auditionSong,
    stopAudition,
    togglePlay,
    pauseForMedia,
    seek,
    search,
    createRoom,
    joinRoom,
    restoreRoom,
    leaveRoom,
    nextSong,
    login,
    logout,
    copyInvite,
    exportTrace,
  }
}
