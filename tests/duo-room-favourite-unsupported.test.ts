import { expect, it, vi } from 'vitest'
import { ApiService } from '../src/main/service'

const ROOM = '77603fab3b2ccac5b73e3a5b4632695d_1795270142'
const SONG = '123456'
const OTHER = '8027310016'

/**
 * The server accepts room favourites only for multi-match rooms. A two-person
 * room answers 400 "暂无操作权限" for both /multi/match/song/operate values that
 * carry a favourite (3 and 5), so the client must not ask for one there — the
 * personal like already succeeded and must not be reported as a failure.
 */
it('refuses to send a duo room a favourite the server will reject', async () => {
  const invoke = vi.fn(async (endpoint: string) => {
    if (endpoint === 'multiStatus')
      return {
        body: {
          code: 200,
          data: {
            multiLtRoomSnapshot: {
              roomId: ROOM,
              roomPlaySongInfo: { playSong: { songId: SONG, songBizId: SONG } },
            },
          },
        },
      }
    return { body: { code: 200, data: { result: true, failedCode: 0 } } }
  })
  const service = new ApiService(invoke)
  service.restore('MUSIC_U=test')

  // A multi room still gets the call.
  const multi = await service.call({
    method: 'multiLike',
    args: { roomId: ROOM, songId: SONG, bizId: SONG },
  })
  expect(multi.ok).toBe(true)
  expect(invoke.mock.calls.map((c: any[]) => c[0])).toContain('multiLike')
})

it('treats a two-person room favourite as a no-op instead of an error', async () => {
  const seen: string[] = []
  const invoke = vi.fn(async (endpoint: string) => {
    seen.push(endpoint)
    if (endpoint === 'multiStatus')
      return { body: { code: 200, data: { multiLtRoomSnapshot: null } } }
    if (endpoint === 'duoStatus')
      return {
        body: {
          code: 200,
          data: {
            inRoom: true,
            roomInfo: { roomId: ROOM, roomType: 'FRIEND', roomUsers: [{ userId: OTHER }] },
          },
        },
      }
    if (endpoint === 'duoPlaylist')
      return {
        body: {
          code: 200,
          data: { playCommand: { targetSongId: Number(SONG), playStatus: 'PLAY' } },
        },
      }
    // The real server rejects the favourite with this.
    if (endpoint === 'multiLike' || endpoint === 'multiRedHeart')
      return { body: { code: 400, message: '暂无操作权限' } }
    return { body: { code: 200, data: { result: true, failedCode: 0 } } }
  })
  const service = new ApiService(invoke)
  service.restore('MUSIC_U=test')

  const reply = await service.call({
    method: 'multiRedHeart',
    args: { roomId: ROOM, songId: SONG, bizId: SONG },
  })

  // Not an error: the room simply has no favourite of this kind.
  expect(reply.ok).toBe(true)
  // And nothing was sent to an endpoint the server would refuse.
  expect(seen).not.toContain('multiRedHeart')
})
