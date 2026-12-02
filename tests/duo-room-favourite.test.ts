import { expect, it, vi } from 'vitest'
import { ApiService } from '../src/main/service'

const ROOM = '77603fab3b2ccac5b73e3a5b4632695d_1795270142'
const SONG = '123456'

/**
 * A two-person ("duo") room is invisible on the multi endpoint: the server
 * answers with no `multiLtRoomSnapshot` at all. Verification therefore has to
 * fall back to the duo endpoint, exactly like the polling loop does. Without
 * that fallback every in-room favourite failed with "your account has left this
 * room" — the message the user saw when they hearted a track.
 */
it('does not report a two-person room as left when the multi endpoint is empty', async () => {
  const seen: string[] = []
  const invoke = vi.fn(async (endpoint: string) => {
    seen.push(endpoint)
    if (endpoint === 'multiStatus')
      return { body: { code: 200, data: { multiLtRoomSnapshot: null } } }
    if (endpoint === 'duoStatus')
      return {
        body: {
          code: 200,
          data: { inRoom: true, roomInfo: { roomId: ROOM, roomType: 'FRIEND' } },
        },
      }
    if (endpoint === 'duoPlaylist')
      return {
        body: {
          code: 200,
          data: {
            playCommand: { targetSongId: Number(SONG), playStatus: 'PLAY', progress: 1000 },
          },
        },
      }
    return { body: { code: 200, data: { result: true, failedCode: 0 } } }
  })
  const service = new ApiService(invoke)
  service.restore('MUSIC_U=test')

  const reply = await service.call({
    method: 'multiRedHeart',
    args: { roomId: ROOM, songId: SONG, bizId: SONG },
  })

  expect(reply.ok).toBe(true)
  expect(seen).toContain('duoStatus')
})

it('still refuses a favourite when the account is in no room at all', async () => {
  const invoke = vi.fn(async (endpoint: string) => {
    if (endpoint === 'multiStatus')
      return { body: { code: 200, data: { multiLtRoomSnapshot: null } } }
    if (endpoint === 'duoStatus')
      return { body: { code: 200, data: { inRoom: false, roomInfo: null } } }
    return { body: { code: 200, data: { result: true, failedCode: 0 } } }
  })
  const service = new ApiService(invoke)
  service.restore('MUSIC_U=test')

  const reply = await service.call({
    method: 'multiRedHeart',
    args: { roomId: ROOM, songId: SONG, bizId: SONG },
  })

  expect(reply.ok).toBe(false)
  expect(String(reply.error)).toContain('账号')
})

it('refuses a favourite for a track the room has already moved past', async () => {
  const invoke = vi.fn(async (endpoint: string) => {
    if (endpoint === 'multiStatus')
      return {
        body: {
          code: 200,
          data: {
            multiLtRoomSnapshot: {
              roomId: ROOM,
              // The room is now on a different track.
              roomPlaySongInfo: { playSong: { songId: '999999', songBizId: '999999' } },
            },
          },
        },
      }
    return { body: { code: 200, data: { result: true, failedCode: 0 } } }
  })
  const service = new ApiService(invoke)
  service.restore('MUSIC_U=test')

  const reply = await service.call({
    method: 'multiRedHeart',
    args: { roomId: ROOM, songId: SONG, bizId: SONG },
  })

  expect(reply.ok).toBe(false)
})
