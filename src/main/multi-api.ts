// Protocol fields verified in the official multi-listen Android client linked by its share page.
// This table is deliberately closed: the renderer cannot choose arbitrary upstream endpoints.
export const multiEndpoints = {
  multiPreview: '/api/listen/together/multi/landing/info/get',
  multiMatch: '/api/listen/together/multi/match',
  multiMatchCancel: '/api/listen/together/multi/match/cancel',
  multiRematchLeave: '/api/listen/together/multi/match/exit',
  multiCreate: '/api/listen/together/multi/room/create',
  multiJoin: '/api/listen/together/multi/match/ack',
  multiStatus: '/api/listen/together/multi/match/status/get',
  multiHeartbeat: '/api/listen/together/multi/match/heartbeat',
  multiPlayed: '/api/listen/together/multi/match/played/song/list',
  multiQueue: '/api/listen/together/multi/match/wait/song/list',
  multiSongInfo: '/api/listen/together/multi/played/song/info',
  multiRemove: '/api/listen/together/multi/match/song/operate',
  multiUp: '/api/listen/together/multi/match/song/operate',
  multiLike: '/api/listen/together/multi/match/song/operate',
  multiRedHeart: '/api/listen/together/multi/match/song/operate',
  multiAdd: '/api/listen/together/multi/match/song/operate',
  multiNext: '/api/listen/together/multi/match/song/operate',
  multiLeave: '/api/listen/together/multi/match/exit',
  multiChatHistory: '/api/listen/together/multi/match/msg/history',
  multiChatSend: '/api/middle/im/chatroom/send',
  // Classic two-person rooms run on a separate protocol from multi-match rooms.
  // Same cookie, older endpoint family under /api/listen/together/*.
  duoStatus: '/api/listen/together/status/get',
  duoPlaylist: '/api/listen/together/sync/playlist/get',
  duoStats: '/api/listen/together/relation/statistics/get/v2',
  duoCommand: '/api/listen/together/play/command/report',
  duoSyncList: '/api/listen/together/sync/list/command/report',
  duoHeartbeat: '/api/listen/together/heartbeat',
  duoLeave: '/api/listen/together/end/v2',
} as const
export type MultiMethod = keyof typeof multiEndpoints
export function multiPayload(method: MultiMethod, args: Record<string, unknown>, checkToken = '') {
  const roomId = args.roomId
  switch (method) {
    case 'multiMatch':
      return { songId: args.songId, checkToken }
    case 'multiMatchCancel':
      return {}
    case 'multiRematchLeave':
      return { roomId, exitType: 'CHANGE_ROOM' }
    case 'multiCreate':
      return {
        type: args.allowStrangerMatch === true ? 2 : 1,
        songId: args.songId,
        groupIds: '[]',
        inviteUids: '[]',
        checkToken,
      }
    case 'multiJoin':
      return { roomId, inviterUid: args.inviterUid, agree: true, checkToken }
    case 'multiPreview':
      return { roomId, inviterUid: args.inviterUid }
    case 'multiStatus':
    case 'duoStatus':
      return {}
    case 'duoHeartbeat':
      return { roomId }
    case 'duoPlaylist':
      return { roomId }
    case 'duoStats':
      // Official client posts both members' ids; a GET returns 400.
      return {
        roomId: String(args.roomId ?? ''),
        roomUserIds: String(args.roomUserIds ?? '[]'),
      }
    case 'duoSyncList':
      // Mirrors the bundled module: one JSON blob under playlistParam, and the
      // version is a list of {userId, version} entries.
      return {
        roomId,
        playlistParam: JSON.stringify({
          commandType: String(args.commandType ?? 'REPLACE'),
          version: [{ userId: String(args.userId ?? ''), version: Number(args.version) || 1 }],
          anchorSongId: '',
          anchorPosition: -1,
          randomList: Array.isArray(args.randomList) ? args.randomList : [],
          displayList: Array.isArray(args.displayList) ? args.displayList : [],
        }),
      }
    case 'duoCommand':
      // The server expects one JSON blob, not flat fields.
      return {
        roomId,
        commandInfo: JSON.stringify({
          commandType: String(args.commandType),
          progress: Number(args.progress) || 0,
          playStatus: String(args.playStatus ?? 'PLAY'),
          formerSongId: args.formerSongId == null ? '-1' : String(args.formerSongId),
          targetSongId: String(args.targetSongId),
          clientSeq: Number(args.clientSeq) || 1,
        }),
      }
    case 'duoLeave':
      return { roomId }
    case 'multiChatHistory':
      return {
        roomId,
        direction: 0,
        page: JSON.stringify({ size: 50, ...(args.cursor ? { cursor: args.cursor } : {}) }),
      }
    case 'multiChatSend':
      return {
        chatroomId: args.chatRoomId,
        msgType: 0,
        clientExt: JSON.stringify({
          bizType: 'listenTogether',
          ltType: 'MULTI_MATCH_SONG',
          roomId,
          ...(args.emoji ? { emoji: args.emoji } : {}),
        }),
        msgBody: JSON.stringify({ msg: args.text, msgType: 0 }),
      }
    case 'multiHeartbeat':
      return { roomId }
    case 'multiPlayed':
      return { roomId, sort: 1, page: JSON.stringify({ size: 20, cursor: args.cursor || '' }) }
    case 'multiQueue':
      return { roomId, page: JSON.stringify({ size: 20, cursor: args.cursor || '' }) }
    case 'multiSongInfo':
      return { roomId, songBizId: args.bizId }
    case 'multiRemove':
    case 'multiUp':
    case 'multiLike':
    case 'multiRedHeart':
      return {
        roomId,
        songId: args.songId,
        bizId: args.bizId,
        operate: { multiRemove: 7, multiUp: 2, multiLike: 3, multiRedHeart: 5 }[method],
        checkToken,
      }
    case 'multiLeave':
      return { roomId, exitType: 'NORMAL_END' }
    case 'multiAdd':
      return { roomId, songId: args.songId, bizId: '0', operate: 1, checkToken }
    case 'multiNext':
      return { roomId, songId: args.songId, bizId: args.bizId, operate: 4, checkToken }
  }
}
export const multiMutations = new Set([
  'multiMatch',
  'multiMatchCancel',
  'multiRematchLeave',
  'multiCreate',
  'multiJoin',
  'multiAdd',
  'multiNext',
  'multiLeave',
  'multiChatSend',
  'multiRemove',
  'multiUp',
  'multiLike',
  'multiRedHeart',
  'duoLeave',
])
