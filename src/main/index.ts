import { getUiLanguage, t } from '../shared/ui-language'
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  shell,
  systemPreferences,
  utilityProcess,
} from 'electron'
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Reply, Request, Trace } from '../shared/types'
import { SEND_METHODS } from '../shared/private-messages'
import { messageStickerSource } from '../shared/sticker-source'
import { FullScreenController } from './fullscreen'
import { musicMessageLink } from '../shared/message-content'
import {
  neteaseAssetUrl,
  validateMediaRequest,
  type MediaReply,
  type MediaRequest,
} from '../shared/media'
import { validate } from './service'
import { SettingsStore } from './settings'
import {
  closeLyricsWindow,
  hideLyricsWindow,
  isLyricsWindowVisible,
  lyricsPagePath,
  lyricsWindow,
  lyricAppearance,
  lyricBackgroundImage,
  lyricsLocked,
  setLyricBackgroundImage,
  lyricsWindowState,
  setLyricAppearance,
  onLyricsWindowChange,
  pushLyricsState,
  setLyricsLocked,
  showLyricsWindow,
} from './lyrics-window'
import { DesktopController, windowBackground } from './desktop'
import {
  MIN_WINDOW_SIZE,
  restoreWindow,
  validatePreferences,
  type WindowGeometry,
} from '../shared/desktop'
import { normalizeStoredPlayerBackground, preparePlayerBackground } from './player-background-image'
import { autoUpdater } from 'electron-updater'
import { UpdateController } from './updates'
import { PROJECT_LINKS, updateSupport, type ProjectLink } from '../shared/updates'

app.setName('Cloud4Mac')

/**
 * Carry a previous install's data over on first launch under the new name.
 * Renaming the app changes Electron's userData directory, which holds the saved
 * session, settings and localStorage; without this the app would look signed out.
 */
function migrateLegacyUserData() {
  if (process.env.MUSIC_PARTY_PROFILE) return
  const current = app.getPath('userData')
  const legacy = join(app.getPath('appData'), 'Music Party')
  if (current === legacy) return
  try {
    // Electron creates the userData directory before this runs, so "does the
    // directory exist" is always true. The real question is whether this install
    // has a session of its own yet: Local State is written by Chromium on first
    // boot and holds the cookie encryption key, so its absence means fresh.
    if (existsSync(join(current, 'Local State'))) return
    if (!existsSync(legacy)) return
    mkdirSync(current, { recursive: true })
    cpSync(legacy, current, { recursive: true, errorOnExist: false, force: false })
  } catch {
    // A failed migration must not stop the app from starting.
  }
}
migrateLegacyUserData()
// Chromium's native overlay scrollbars retain platform scrolling and hit testing.
const enabledFeatures = app.commandLine.getSwitchValue('enable-features')
app.commandLine.appendSwitch(
  'enable-features',
  [enabledFeatures, 'OverlayScrollbar'].filter(Boolean).join(','),
)
if (process.env.MUSIC_PARTY_PROFILE) app.setPath('userData', process.env.MUSIC_PARTY_PROFILE)
const primaryInstance = app.requestSingleInstanceLock()
if (!primaryInstance) app.quit()
let win: BrowserWindow | null = null
let normalGeometry: WindowGeometry | undefined
let store: SettingsStore
let desktop: DesktopController | null = null
let quitting = false
let updates: UpdateController | null = null
let updateTimer: ReturnType<typeof setTimeout> | undefined
let normalFrame = { width: 0, height: 0 }
let boundsTimer: ReturnType<typeof setTimeout> | undefined
let microphoneUntil = 0
const mediaPending = new Map<
  number,
  {
    resolve: (reply: MediaReply) => void
    timer: ReturnType<typeof setTimeout>
    requestId: string
    phase: string
    started: number
    meta: { kind: string; destination: string; size: number; mime: string }
  }
>()
function captureBounds() {
  if (
    !win ||
    win.isDestroyed() ||
    win.isMaximized() ||
    win.isMinimized() ||
    win.isFullScreen() ||
    desktop?.fullscreen?.value
  )
    return
  // Content size can still include the fullscreen surface during the restore event.
  const bounds = win.getNormalBounds()
  normalGeometry = {
    ...bounds,
    width: bounds.width - normalFrame.width,
    height: bounds.height - normalFrame.height,
    maximized: false,
  }
}
function saveBounds() {
  if (
    !win ||
    win.isDestroyed() ||
    win.isMinimized() ||
    win.isFullScreen() ||
    desktop?.fullscreen?.value ||
    !store
  )
    return
  try {
    captureBounds()
    if (normalGeometry) store.saveWindow({ ...normalGeometry, maximized: win.isMaximized() })
  } catch {
    desktop?.notify()
  }
}
function scheduleBounds() {
  captureBounds()
  clearTimeout(boundsTimer)
  boundsTimer = setTimeout(saveBounds, 300)
}
app.on('second-instance', () => desktop?.show())
let child: Electron.UtilityProcess | null = null
let nextId = 0
let traces: Trace[] = []
let sessionSaveFailed = false
const pending = new Map<
  number,
  { resolve: (reply: Reply) => void; timer: ReturnType<typeof setTimeout> }
>()
function canPersist() {
  return (
    safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
}
function assertSender(event: Electron.IpcMainInvokeEvent) {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame)
    throw new Error(t('index.thisRequestMustComeFromTheApplicationWindow'))
}
function startWorker() {
  const temp = join(app.getPath('userData'), 'api-runtime')
  mkdirSync(temp, { recursive: true, mode: 0o700 })
  const sessionFile = join(app.getPath('userData'), 'session.enc')
  child = utilityProcess.fork(join(__dirname, 'worker.js'), [], {
    serviceName: 'Cloud4Mac API',
    stdio: 'ignore',
    env: {
      ...process.env,
      TMPDIR: temp,
      TMP: temp,
      TEMP: temp,
      NETEASE_COOKIE: '',
      MUSIC_PARTY_LANGUAGE: getUiLanguage(),
      MUSIC_PARTY_IM_DEBUG: process.env.MUSIC_PARTY_IM_DEBUG ?? (app.isPackaged ? '0' : '1'),
    },
  })
  let cookie = ''
  if (canPersist()) {
    try {
      cookie = safeStorage.decryptString(readFileSync(sessionFile))
    } catch {}
  }
  child.postMessage({ type: 'restore', cookie })
  child.on('message', (message) => {
    if (message.type === 'private-notifications')
      win?.webContents.send('private-notifications', message.batch)
    if (message.type === 'room-members') win?.webContents.send('room-members', message.update)
    if (message.type === 'room-command') win?.webContents.send('room-command', message.command)
    if (message.type === 'im-debug') {
      const raw =
        typeof message.content === 'string' ? message.content : JSON.stringify(message.content)
      console.log(
        `[IM ${new Date(Number(message.timestamp) || Date.now()).toISOString()}] ${String(raw).slice(0, 20000)}`,
      )
    }
    if (message.type === 'media-progress') {
      for (const task of mediaPending.values())
        if (task.requestId === message.progress.requestId) task.phase = message.progress.phase
      win?.webContents.send('media-progress', message.progress)
    }
    if (message.type === 'media-reply') {
      const task = mediaPending.get(message.id)
      if (task) {
        clearTimeout(task.timer)
        mediaPending.delete(message.id)
        const trace: Trace = {
          id: -message.id,
          time: new Date().toISOString(),
          method: 'mediaSend',
          duration: Date.now() - task.started,
          ok: message.reply.ok,
          request: task.meta,
          response: {
            ok: message.reply.ok,
            code: message.reply.code,
            phase: task.phase,
            deliveryUnknown: message.reply.deliveryUnknown === true,
          },
        }
        traces = [...traces.slice(-299), trace]
        win?.webContents.send('trace', trace)
        task.resolve(message.reply)
      }
    }
    if (message.type === 'cookie') {
      try {
        if (!message.cookie) rmSync(sessionFile, { force: true })
        else if (canPersist())
          writeFileSync(sessionFile, safeStorage.encryptString(message.cookie), { mode: 0o600 })
      } catch {
        sessionSaveFailed = true
      }
    }
    if (message.type === 'reply') {
      const task = pending.get(message.id)
      if (!task) return
      clearTimeout(task.timer)
      pending.delete(message.id)
      const trace = message.reply.trace as Trace | undefined
      if (trace) {
        traces = [...traces.slice(-299), trace]
        win?.webContents.send('trace', trace)
      }
      task.resolve(message.reply)
    }
  })
  child.on('exit', () => {
    for (const task of mediaPending.values()) {
      clearTimeout(task.timer)
      task.resolve({
        ok: false,
        error: t('index.theApiProcessStoppedRefreshTheConversationTo'),
        deliveryUnknown: task.phase === 'sending',
      })
    }
    mediaPending.clear()
    child = null
    for (const task of pending.values()) {
      clearTimeout(task.timer)
      task.resolve({
        ok: false,
        error: t('index.theApiProcessStoppedRestartMusicParty'),
      })
    }
    pending.clear()
  })
}

function callApi(request: Request): Promise<Reply> {
  return callWorker({ type: 'call', request }, SEND_METHODS.has(request.method))
}
function callWorker(message: Record<string, unknown>, deliveryUnknown = false): Promise<Reply> {
  if (!child)
    return Promise.resolve({
      ok: false,
      error: t('common.theApiProcessIsUnavailableRestartMusicParty'),
    })
  return new Promise<Reply>((resolve) => {
    const id = ++nextId
    const timer = setTimeout(() => {
      pending.delete(id)
      resolve({
        ok: false,
        error: t('index.theRequestTimedOutCheckTheRoomStatus'),
        deliveryUnknown,
      })
    }, 45000)
    pending.set(id, { resolve, timer })
    child!.postMessage({ ...message, id })
  })
}
async function workerResult(message: Record<string, unknown>) {
  const reply = await callWorker(message)
  if (!reply.ok)
    throw new Error(reply.error || t('index.theNotificationServiceIsTemporarilyUnavailable'))
  return reply.data
}

function prepareExit() {
  if (quitting) return
  quitting = true
  clearTimeout(boundsTimer)
  saveBounds()
}
function cancelExitPreparation() {
  quitting = false
  desktop?.show()
  win?.webContents.send('lifecycle', 'resume')
}

app.whenReady().then(() => {
  if (!primaryInstance) return
  store = new SettingsStore(join(app.getPath('userData'), 'settings.json'))
  desktop = new DesktopController(
    store,
    () => win,
    () => app.quit(),
    (language) => child?.postMessage({ type: 'ui-language', language }),
  )
  desktop.setup()
  startWorker()
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.allowDowngrade = false
  autoUpdater.allowPrerelease = false
  autoUpdater.logger = null
  // Point at this fork: the upstream feed would offer Music Party builds.
  autoUpdater.setFeedURL({ provider: 'github', owner: 'Ky1e1337', repo: 'cloud4mac' })
  const unsupported = updateSupport(app.isPackaged, process.platform, process.env.APPIMAGE)
  updates = new UpdateController(
    autoUpdater,
    app.getVersion(),
    unsupported,
    (state) => win?.webContents.send('update-state-changed', state),
    async () => {
      prepareExit()
      app.releaseSingleInstanceLock()
    },
    () => {
      cancelExitPreparation()
      if (!app.requestSingleInstanceLock()) app.quit()
    },
  )
  if (!unsupported) {
    const check = () => {
      if (!quitting) updates?.check()
      updateTimer = setTimeout(check, 6 * 60 * 60 * 1000)
      updateTimer.unref()
    }
    updateTimer = setTimeout(check, 30000)
    updateTimer.unref()
  }
  ipcMain.handle('project-open', async (event, key: unknown) => {
    assertSender(event)
    if (typeof key !== 'string' || !Object.hasOwn(PROJECT_LINKS, key))
      throw new Error(t('index.unsupportedProjectLink'))
    await shell.openExternal(PROJECT_LINKS[key as ProjectLink])
  })
  ipcMain.handle('message-link-open', async (event, value: unknown) => {
    assertSender(event)
    const url = musicMessageLink(value) || neteaseAssetUrl(value)
    if (!url) throw new Error(t('index.thisMessageDoesntContainANeteaseCloudMusic'))
    await shell.openExternal(url)
  })
  ipcMain.handle('microphone-request', async (event) => {
    assertSender(event)
    if (process.platform === 'darwin' && !(await systemPreferences.askForMediaAccess('microphone')))
      throw new Error(t('index.allowMicrophoneAccessInYourSystemSettings'))
    microphoneUntil = Date.now() + 10000
  })
  ipcMain.handle('media-cancel', (event, requestId: unknown) => {
    assertSender(event)
    if (typeof requestId === 'string' && /^[0-9a-f-]{36}$/i.test(requestId))
      child?.postMessage({ type: 'media-cancel', requestId })
  })
  ipcMain.handle('media-send', (event, value: unknown) => {
    assertSender(event)
    let request: MediaRequest
    try {
      request = validateMediaRequest(value)
    } catch (error: any) {
      return { ok: false, error: error.message }
    }
    if (!child)
      return {
        ok: false,
        error: t('common.theApiProcessIsUnavailableRestartMusicParty'),
      }
    if (mediaPending.size)
      return {
        ok: false,
        error: t('common.waitForTheCurrentAttachmentToFinish'),
      }
    return new Promise<MediaReply>((resolve) => {
      const id = ++nextId
      const requestId = request.requestId
      const timer = setTimeout(
        () => {
          const task = mediaPending.get(id)
          mediaPending.delete(id)
          child?.postMessage({ type: 'media-cancel', requestId })
          resolve({
            ok: false,
            error: t('index.theAttachmentRequestTimedOutRefreshTheConversation'),
            deliveryUnknown: task?.phase === 'sending',
          })
        },
        10 * 60 * 1000,
      )
      mediaPending.set(id, {
        resolve,
        timer,
        requestId,
        phase: 'uploading',
        started: Date.now(),
        meta: {
          kind: request.file.kind,
          destination: request.target.kind,
          size: request.file.data.byteLength,
          mime: request.file.mime,
        },
      })
      child!.postMessage({ type: 'media-send', id, request })
    })
  })
  ipcMain.handle('sticker-image', (event, value: any) => {
    assertSender(event)
    const image = value?.image
    if (
      typeof value?.requestId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(value.requestId) ||
      image?.kind !== 'image' ||
      !messageStickerSource(image)
    )
      return { ok: false, error: t('index.invalidImageDetails') }
    if (!child)
      return {
        ok: false,
        error: t('common.theApiProcessIsUnavailableRestartMusicParty'),
      }
    if (mediaPending.size)
      return {
        ok: false,
        error: t('common.waitForTheCurrentAttachmentToFinish'),
      }
    return new Promise<MediaReply>((resolve) => {
      const id = ++nextId
      const requestId = value.requestId
      const timer = setTimeout(() => {
        mediaPending.delete(id)
        child?.postMessage({ type: 'media-cancel', requestId })
        resolve({
          ok: false,
          error: t('index.couldntConfirmThatTheImageWasAddedRefresh'),
          deliveryUnknown: true,
        })
      }, 120000)
      mediaPending.set(id, {
        resolve,
        timer,
        requestId,
        phase: 'uploading',
        started: Date.now(),
        meta: { kind: 'image', destination: 'sticker', size: 0, mime: 'unknown' },
      })
      child!.postMessage({
        type: 'sticker-image',
        id,
        request: {
          requestId,
          image: { kind: 'image', url: image.url, width: image.width, height: image.height },
        },
      })
    })
  })
  ipcMain.handle('private-notifications', (event, cursor: unknown = 0, session?: unknown) => {
    assertSender(event)
    if (
      !Number.isSafeInteger(cursor) ||
      Number(cursor) < 0 ||
      (session !== undefined && (typeof session !== 'string' || session.length > 128))
    )
      throw new Error(t('index.invalidNotificationCursor'))
    return workerResult({ type: 'notifications', cursor, session })
  })
  ipcMain.handle('join-im-chatroom', (event, chatroomId: unknown) => {
    assertSender(event)
    if (typeof chatroomId !== 'string' || !/^[1-9]\d{0,23}$/.test(chatroomId))
      throw new Error(t('index.invalidChatRoomId'))
    child?.postMessage({ type: 'join-chatroom', chatroomId })
  })
  ipcMain.handle('leave-im-chatroom', (event) => {
    assertSender(event)
    child?.postMessage({ type: 'leave-chatroom' })
  })
  for (const type of ['match-open', 'match-poll', 'match-close'])
    ipcMain.handle(type, (event, attemptId?: unknown) => {
      assertSender(event)
      if (
        !(type === 'match-close' && attemptId === undefined) &&
        (typeof attemptId !== 'string' || !/^[0-9a-f-]{36}$/i.test(attemptId))
      )
        throw new Error(t('index.invalidMatchId'))
      return workerResult({ type, attemptId })
    })
  ipcMain.handle('update-state', (event) => {
    assertSender(event)
    return updates!.state
  })
  ipcMain.handle('update-action', (event, action: unknown) => {
    assertSender(event)
    if (action === 'check') return updates!.check()
    if (action === 'download') return updates!.download()
    if (action === 'install') return updates!.install()
    throw new Error(t('index.unsupportedUpdateAction'))
  })
  powerMonitor.on('suspend', () => win?.webContents.send('lifecycle', 'suspend'))
  powerMonitor.on('resume', () => win?.webContents.send('lifecycle', 'resume'))
  ipcMain.handle('api', (event, request: Request) => {
    assertSender(event)
    try {
      validate(request)
    } catch (error: any) {
      return { ok: false, error: error.message }
    }
    return callApi(request)
  })
  ipcMain.handle('desktop-info', (event) => {
    assertSender(event)
    return desktop!.info()
  })
  ipcMain.handle('window-action', (event, action: unknown) => {
    assertSender(event)
    if (!win || win.isDestroyed()) return
    if (action === 'minimize') win.minimize()
    else if (action === 'toggle-maximize') {
      if (win.isMaximized()) win.unmaximize()
      else win.maximize()
    } else if (action === 'close') win.close()
    else throw new Error(t('index.invalidWindowAction'))
  })
  ipcMain.handle('desktop-fullscreen', async (event, value: unknown) => {
    assertSender(event)
    if (typeof value !== 'boolean' && value !== 'toggle')
      throw new Error(t('index.invalidFullScreenState'))
    saveBounds()
    await desktop!.fullscreen!.set(value)
    return desktop!.info()
  })
  ipcMain.handle('desktop-settings', (event, value: unknown) => {
    assertSender(event)
    const preferences = validatePreferences(value, store.preferences.playerBackground),
      background = preferences.playerBackground
    if (background?.image && background.image !== store.preferences.playerBackground.image)
      background.image = normalizeStoredPlayerBackground(background.image, (bytes) =>
        nativeImage.createFromBuffer(bytes),
      )
    return desktop!.updatePreferences(preferences)
  })
  ipcMain.handle('player-background-image', (event, bytes: unknown) => {
    assertSender(event)
    return preparePlayerBackground(bytes, (value) => nativeImage.createFromBuffer(value))
  })
  ipcMain.handle('desktop-media', (event, value: unknown) => {
    assertSender(event)
    desktop!.updateMedia(value)
  })
  ipcMain.handle('desktop-quit', (event) => {
    assertSender(event)
    app.quit()
  })

  // The lyric bar is its own window, so these accept either of our two
  // webContents — but nothing else.
  const lyricsOptions = () => ({
    bounds: store.lyricsWindow,
    preload: join(__dirname, '../preload/index.js'),
    page: lyricsPagePath(__dirname),
    icon: join(app.getAppPath(), 'resources/icon.png'),
    onSaveBounds: (bounds: { x: number; y: number; width: number; height: number }) => {
      try {
        store.saveLyricsWindow(bounds)
      } catch {
        /* A failed write must not take the bar down. */
      }
    },
  })
  const assertAppSender = (event: Electron.IpcMainInvokeEvent) => {
    const fromMain =
      !!win && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame
    const fromLyrics = !!lyricsWindow() && event.sender === lyricsWindow()!.webContents
    if (!fromMain && !fromLyrics)
      throw new Error(t('index.thisRequestMustComeFromTheApplicationWindow'))
  }
  ipcMain.handle('lyrics-window-state', (event) => {
    assertAppSender(event)
    return lyricsWindowState()
  })
  ipcMain.handle('lyrics-window-toggle', (event) => {
    assertAppSender(event)
    if (isLyricsWindowVisible()) {
      hideLyricsWindow()
      return { open: false, locked: lyricsLocked() }
    }
    showLyricsWindow(lyricsOptions())
    // The window is created now but only reports visible after its first
    // paint; the caller already knows the intent.
    return { open: true, locked: lyricsLocked() }
  })
  ipcMain.handle('lyrics-window-close', (event) => {
    assertAppSender(event)
    closeLyricsWindow()
  })
  ipcMain.handle('lyrics-window-lock', (event, value: unknown) => {
    assertAppSender(event)
    return setLyricsLocked(value === true)
  })
  // Mirror the bar's real visibility into the main window so its button
  // reflects a close that happened from the bar itself.
  onLyricsWindowChange((open) => {
    if (win && !win.isDestroyed()) win.webContents.send('lyrics-window-changed', open)
  })
  ipcMain.on('lyrics-push', (event, state) => {
    // Only the main window may drive the bar.
    if (!win || event.sender !== win.webContents) return
    if (!state || typeof state !== 'object') return
    pushLyricsState(state)
  })
  // The lyric background lives in its own file, not in settings.json: the
  // appearance object is rewritten on every slider tick and a base64 PNG there
  // would mean writing megabytes while the user drags.
  const lyricsBackgroundFile = () => join(app.getPath('userData'), 'lyrics-background.png')
  const loadLyricsBackground = () => {
    try {
      const bytes = readFileSync(lyricsBackgroundFile())
      setLyricBackgroundImage(`data:image/png;base64,${bytes.toString('base64')}`)
    } catch {
      setLyricBackgroundImage('')
    }
  }
  ipcMain.handle('lyrics-background-pick', async (event) => {
    // Called from the bar's own settings panel.
    assertAppSender(event)
    // Parent to the bar, not the main window: the bar can be showing over
    // another app's full-screen space while the main window sits on a different
    // desktop, and a sheet attached to an off-screen window looks like the
    // button did nothing at all.
    const parent = lyricsWindow() ?? win
    const options: Electron.OpenDialogOptions = {
      title: t('desktopLyrics.chooseBackground'),
      properties: ['openFile'],
      filters: [{ name: t('desktopLyrics.images'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic'] }],
    }
    const picked = parent
      ? await dialog.showOpenDialog(parent, options)
      : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths.length) return { image: lyricBackgroundImage() }
    const bytes = readFileSync(picked.filePaths[0])
    // Same validation and downscaling as the player background, so a 40 MB
    // photo cannot end up as the bar's texture.
    let prepared
    try {
      prepared = preparePlayerBackground(new Uint8Array(bytes), (value) =>
        nativeImage.createFromBuffer(value),
      )
    } catch (error: any) {
      return { error: String(error?.message || t('desktopLyrics.chooseBackground')) }
    }
    const base64 = String(prepared.image).replace(/^data:image\/png;base64,/, '')
    writeFileSync(lyricsBackgroundFile(), Buffer.from(base64, 'base64'), { mode: 0o600 })
    setLyricBackgroundImage(prepared.image)
    return { image: prepared.image }
  })
  ipcMain.handle('lyrics-background-clear', (event) => {
    assertAppSender(event)
    try {
      rmSync(lyricsBackgroundFile(), { force: true })
    } catch {
      /* Nothing to remove. */
    }
    setLyricBackgroundImage('')
    return { image: '' }
  })
  // The bar asks for it on mount; the main window never needs it.
  ipcMain.handle('lyrics-background-get', (event) => {
    assertAppSender(event)
    return lyricBackgroundImage()
  })
  // Load the saved image once, so a reopened bar shows it immediately.
  loadLyricsBackground()
  ipcMain.handle('lyrics-appearance-get', (event) => {
    assertAppSender(event)
    return lyricAppearance()
  })
  ipcMain.handle('lyrics-appearance-set', (event, value: unknown) => {
    assertAppSender(event)
    const next = setLyricAppearance((value || {}) as Record<string, never>)
    try {
      store.saveLyricLook(next)
    } catch {
      /* A failed write must not lose the change for this run. */
    }
    return next
  })
  ipcMain.on('lyrics-command', (event, command) => {
    // The bar is a separate window, so it asks through us; the main window
    // owns playback and already listens on this channel.
    const fromLyrics = !!lyricsWindow() && event.sender === lyricsWindow()!.webContents
    if (!fromLyrics) return
    if (!['toggle', 'play', 'pause', 'next', 'previous'].includes(String(command))) return
    if (win && !win.isDestroyed()) win.webContents.send('desktop-command', command)
  })

  ipcMain.handle('session-info', (event) => {
    assertSender(event)
    return {
      version: app.getVersion(),
      persistent: canPersist() && !sessionSaveFailed,
      reason: sessionSaveFailed
        ? t('index.couldntSaveSignInDetailsYouCanStay')
        : canPersist()
          ? t('index.signInDetailsAreEncryptedWithTheSystem')
          : t('index.theSystemKeychainIsUnavailableYoullStaySigned'),
    }
  })
  ipcMain.handle('copy', (event, text: string) => {
    assertSender(event)
    if (typeof text === 'string' && text.length < 10000) clipboard.writeText(text)
  })
  ipcMain.handle('export-trace', async (event) => {
    assertSender(event)
    const result = await dialog.showSaveDialog(win!, {
      defaultPath: `music-party-probe-${Date.now()}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    })
    if (result.canceled || !result.filePath) return false
    writeFileSync(
      result.filePath,
      JSON.stringify(
        {
          app: 'music-party',
          stage: 'protocol-probe',
          exportedAt: new Date().toISOString(),
          note: t('index.credentialsAndLinksAreHiddenRoomUserAnd'),
          traces,
        },
        null,
        2,
      ),
      { mode: 0o600 },
    )
    return true
  })
  const createWindow = () => {
    const areas = [
      screen.getPrimaryDisplay().workArea,
      ...screen
        .getAllDisplays()
        .filter((display) => display.id !== screen.getPrimaryDisplay().id)
        .map((display) => display.workArea),
    ]
    const initial = restoreWindow(store.window, areas)
    win = new BrowserWindow({
      show: false,
      x: initial.x,
      y: initial.y,
      width: initial.width,
      height: initial.height,
      useContentSize: true,
      title: 'Cloud4Mac',
      icon: join(app.getAppPath(), 'resources/icon.png'),
      backgroundColor: windowBackground(desktop!.info().resolvedTheme === 'dark'),
      frame: false,
      autoHideMenuBar: true,
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
        zoomMode: 'isolated',
        zoomFactor: store.preferences.fontScale / 100,
      },
    })
    win.setMenu(null)
    const outer = win.getBounds()
    const content = win.getContentBounds()
    normalFrame = {
      width: Math.max(0, outer.width - content.width),
      height: Math.max(0, outer.height - content.height),
    }
    const geometry = restoreWindow(store.window, areas, normalFrame)
    win.setBounds({
      x: geometry.x,
      y: geometry.y,
      width: geometry.width + normalFrame.width,
      height: geometry.height + normalFrame.height,
    })
    win.setMinimumSize(
      Math.min(MIN_WINDOW_SIZE.width, geometry.width) + normalFrame.width,
      Math.min(MIN_WINDOW_SIZE.height, geometry.height) + normalFrame.height,
    )
    normalGeometry = geometry
    if (geometry.maximized) win.maximize()
    win.show()
    win.on('resize', scheduleBounds)
    win.on('move', scheduleBounds)
    const onMaximizeChange = () => {
      scheduleBounds()
      desktop?.notify()
    }
    win.on('maximize', onMaximizeChange)
    win.on('unmaximize', onMaximizeChange)
    win.on('app-command', (event, command) => {
      if (command === 'browser-backward' || command === 'browser-forward') {
        event.preventDefault()
        win?.webContents.send('navigate', command === 'browser-backward' ? 'back' : 'forward')
      }
    })
    desktop!.fullscreen = new FullScreenController(win, () => desktop?.notify())
    win.on('leave-full-screen', () => {
      scheduleBounds()
    })
    win.on('close', (event) => {
      saveBounds()
      if (!quitting && store.preferences.closeToTray && desktop?.trayAvailable) {
        event.preventDefault()
        win?.hide()
      } else if (!quitting) {
        event.preventDefault()
        // Let the native close event unwind before Electron asks the window to close again.
        setImmediate(() => app.quit())
      }
    })
    win.webContents.on('zoom-changed', (_event, direction) => desktop?.stepDisplaySize(direction))
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.session.setPermissionCheckHandler(
      (wc, permission, _origin, details) =>
        wc === win?.webContents &&
        // Output device *names* come under their own permission. Allowing it
        // reveals which speakers are connected so unplugging can be detected;
        // it grants no audio capture, unlike 'media'.
        (permission === ('speaker-selection' as typeof permission) ||
          (permission === 'media' &&
            Date.now() < microphoneUntil &&
            details.mediaType === 'audio')),
    )
    win.webContents.session.setPermissionRequestHandler((wc, permission, callback, details) => {
      if (wc === win?.webContents && permission === ('speaker-selection' as typeof permission)) {
        callback(true)
        return
      }
      const allowed =
        wc === win?.webContents &&
        permission === 'media' &&
        Date.now() < microphoneUntil &&
        'mediaTypes' in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === 'audio'
      callback(!!allowed)
    })
    if (process.env.ELECTRON_RENDERER_URL) win.loadURL(process.env.ELECTRON_RENDERER_URL)
    else win.loadFile(join(__dirname, '../renderer/index.html'))
    win.on('closed', () => {
      win = null
    })
  }
  createWindow()
  app.on('activate', () => {
    if (!win) createWindow()
    else desktop?.show()
  })
})
app.on('window-all-closed', () => {
  if (!quitting) app.quit()
})
app.on('before-quit', prepareExit)
app.on('will-quit', () => {
  clearTimeout(updateTimer)
  clearTimeout(boundsTimer)
  desktop?.destroy()
  child?.kill()
})
