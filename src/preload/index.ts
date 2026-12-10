import { contextBridge, ipcRenderer } from 'electron'
import type { UpdateState } from '../shared/updates'
import type { DesktopInfo, PlayerCommand, NavigationDirection } from '../shared/desktop'
import type { Bridge, Trace, AccountNotifications } from '../shared/types'
import type { LtMemberUpdate, LtPlayCommand } from '../shared/lt-members'
import type { MediaProgress } from '../shared/media'
import type { DesktopLyricState, LyricAppearance } from '../shared/desktop-lyrics'
const bridge: Bridge = {
  call: (request) => ipcRenderer.invoke('api', request),
  onTrace(callback) {
    const listener = (_event: Electron.IpcRendererEvent, trace: Trace) => callback(trace)
    ipcRenderer.on('trace', listener)
    return () => ipcRenderer.removeListener('trace', listener)
  },
  exportTrace: () => ipcRenderer.invoke('export-trace'),
  sessionInfo: () => ipcRenderer.invoke('session-info'),
  copy: (text) => ipcRenderer.invoke('copy', text),
  openProject: (link) => ipcRenderer.invoke('project-open', link),
  openMessageLink: (url) => ipcRenderer.invoke('message-link-open', url),
  sendMedia: (request) => ipcRenderer.invoke('media-send', request),
  saveStickerImage: (request) => ipcRenderer.invoke('sticker-image', request),
  privateNotifications: (cursor, session) =>
    ipcRenderer.invoke('private-notifications', cursor, session),
  onPrivateNotifications(callback) {
    const listener = (_event: Electron.IpcRendererEvent, batch: AccountNotifications) =>
      callback(batch)
    ipcRenderer.on('private-notifications', listener)
    return () => ipcRenderer.removeListener('private-notifications', listener)
  },
  onRoomCommand(callback: (command: LtPlayCommand) => void) {
    const listener = (_event: Electron.IpcRendererEvent, command: LtPlayCommand) =>
      callback(command)
    ipcRenderer.on('room-command', listener)
    return () => ipcRenderer.removeListener('room-command', listener)
  },
  onRoomMembers(callback) {
    const listener = (_event: Electron.IpcRendererEvent, update: LtMemberUpdate) => callback(update)
    ipcRenderer.on('room-members', listener)
    return () => ipcRenderer.removeListener('room-members', listener)
  },
  matchOpen: (id) => ipcRenderer.invoke('match-open', id),
  matchPoll: (id) => ipcRenderer.invoke('match-poll', id),
  matchClose: (id) => ipcRenderer.invoke('match-close', id),
  joinImChatroom: (chatroomId) => ipcRenderer.invoke('join-im-chatroom', chatroomId),
  leaveImChatroom: () => ipcRenderer.invoke('leave-im-chatroom'),
  cancelMedia: (requestId) => ipcRenderer.invoke('media-cancel', requestId),
  requestMicrophone: () => ipcRenderer.invoke('microphone-request'),
  onMediaProgress(callback) {
    const listener = (_event: Electron.IpcRendererEvent, progress: MediaProgress) =>
      callback(progress)
    ipcRenderer.on('media-progress', listener)
    return () => ipcRenderer.removeListener('media-progress', listener)
  },
  updateState: () => ipcRenderer.invoke('update-state'),
  updateAction: (action) => ipcRenderer.invoke('update-action', action),
  onUpdate(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState) => callback(state)
    ipcRenderer.on('update-state-changed', listener)
    return () => ipcRenderer.removeListener('update-state-changed', listener)
  },
  windowAction: (action) => ipcRenderer.invoke('window-action', action),
  onNavigate(callback) {
    const listener = (_event: Electron.IpcRendererEvent, direction: NavigationDirection) =>
      callback(direction)
    ipcRenderer.on('navigate', listener)
    return () => ipcRenderer.removeListener('navigate', listener)
  },
  desktopInfo: () => ipcRenderer.invoke('desktop-info'),
  setFullScreen: (value) => ipcRenderer.invoke('desktop-fullscreen', value),
  updatePreferences: (value) => ipcRenderer.invoke('desktop-settings', value),
  preparePlayerBackground: (bytes) => ipcRenderer.invoke('player-background-image', bytes),
  updateMedia: (value) => ipcRenderer.invoke('desktop-media', value),
  quit: () => ipcRenderer.invoke('desktop-quit'),
  // Desktop lyric bar. The main window drives it; the bar reports its own
  // open/locked state so both stay in step.
  lyricsWindow: () => ipcRenderer.invoke('lyrics-window-state'),
  toggleLyricsWindow: () => ipcRenderer.invoke('lyrics-window-toggle'),
  closeLyricsWindow: () => ipcRenderer.invoke('lyrics-window-close'),
  setLyricsLocked: (value) => ipcRenderer.invoke('lyrics-window-lock', value),
  pushLyricsState: (state) => ipcRenderer.send('lyrics-push', state),
  onLyricsState(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: DesktopLyricState) =>
      callback(state)
    ipcRenderer.on('lyrics-state', listener)
    return () => ipcRenderer.removeListener('lyrics-state', listener)
  },
  onLyricsWindowChange(callback) {
    const listener = (_event: Electron.IpcRendererEvent, open: boolean) => callback(open)
    ipcRenderer.on('lyrics-window-changed', listener)
    return () => ipcRenderer.removeListener('lyrics-window-changed', listener)
  },
  onLyricsLocked(callback) {
    const listener = (_event: Electron.IpcRendererEvent, locked: boolean) => callback(locked)
    ipcRenderer.on('lyrics-locked', listener)
    return () => ipcRenderer.removeListener('lyrics-locked', listener)
  },
  lyricsAppearance: () => ipcRenderer.invoke('lyrics-appearance-get'),
  setLyricsAppearance: (value) => ipcRenderer.invoke('lyrics-appearance-set', value),
  onLyricsAppearance(callback) {
    const listener = (_event: Electron.IpcRendererEvent, value: LyricAppearance) => callback(value)
    ipcRenderer.on('lyrics-appearance', listener)
    return () => ipcRenderer.removeListener('lyrics-appearance', listener)
  },
  lyricsBackground: () => ipcRenderer.invoke('lyrics-background-get'),
  pickLyricsBackground: () => ipcRenderer.invoke('lyrics-background-pick'),
  clearLyricsBackground: () => ipcRenderer.invoke('lyrics-background-clear'),
  onLyricsBackground(callback) {
    const listener = (_event: Electron.IpcRendererEvent, image: string) => callback(image)
    ipcRenderer.on('lyrics-background-image', listener)
    return () => ipcRenderer.removeListener('lyrics-background-image', listener)
  },
  lyricsCommand: (command) => ipcRenderer.send('lyrics-command', command),
  onDesktopInfo(callback) {
    const listener = (_event: Electron.IpcRendererEvent, info: DesktopInfo) => callback(info)
    ipcRenderer.on('desktop-info', listener)
    return () => ipcRenderer.removeListener('desktop-info', listener)
  },
  onPlayerCommand(callback) {
    const listener = (_event: Electron.IpcRendererEvent, command: PlayerCommand) =>
      callback(command)
    ipcRenderer.on('desktop-command', listener)
    return () => ipcRenderer.removeListener('desktop-command', listener)
  },
  onLifecycle(callback) {
    const listener = (_event: Electron.IpcRendererEvent, state: 'suspend' | 'resume') =>
      callback(state)
    ipcRenderer.on('lifecycle', listener)
    return () => ipcRenderer.removeListener('lifecycle', listener)
  },
}
contextBridge.exposeInMainWorld('together', bridge)
