import { app, BrowserWindow, screen, shell } from 'electron'
import { join } from 'node:path'
import type { DesktopLyricState, LyricAppearance } from '../shared/desktop-lyrics'
import { DEFAULT_APPEARANCE, EMPTY_LYRIC_STATE } from '../shared/desktop-lyrics'

const DEFAULT_SIZE = { width: 720, height: 132 }
const MIN_SIZE = { width: 320, height: 88 }

/**
 * The corner that stays clickable while the bar is locked.
 *
 * A click-through window cannot receive clicks at all, so the lock button would
 * be unreachable. The main process watches the cursor and turns click-through
 * off only over this rectangle — small enough that it never blocks the app
 * behind it in normal use.
 */
const TOOLS_HIT = { width: 150, height: 48 }

let lyricsWin: BrowserWindow | null = null
/** The last state pushed, kept for a bar opened mid-song. */
let latest: DesktopLyricState = EMPTY_LYRIC_STATE
let saveTimer: NodeJS.Timeout | undefined
/** Locked means clicks pass through to whatever is behind the bar. */
let locked = false
/** How the bar is styled; lives here so a reopened bar keeps its look. */
let appearance: LyricAppearance = { ...DEFAULT_APPEARANCE }
/** data URL of the user's own background image, when one is set. */
let customImage = ''
/** Cursor polling, active only while locked. */
let cursorTimer: NodeJS.Timeout | undefined
/**
 * Level re-assertion loop.
 *
 * macOS demotes an always-on-top window whenever another app activates, and
 * drops it out of a full-screen Space entirely. Nothing in the public API
 * prevents that, so the level is re-applied on a timer — the same approach
 * lx-music-desktop uses (`alwaysOnTopTools.startLoop`, 500 ms). Only the level
 * is touched; `setVisibleOnAllWorkspaces` is deliberately not repeated, because
 * re-applying it is what resets the full-screen auxiliary behaviour.
 */
let topTimer: NodeJS.Timeout | undefined

function startTopLoop() {
  stopTopLoop()
  topTimer = setInterval(() => {
    const win = lyricsWindow()
    if (!win || !win.isVisible()) return
    win.setAlwaysOnTop(true, 'screen-saver')
  }, 500)
  topTimer.unref?.()
}

function stopTopLoop() {
  if (!topTimer) return
  clearInterval(topTimer)
  topTimer = undefined
}

/** Main-process subscribers, notified whenever the bar appears or goes away. */
const listeners = new Set<(open: boolean) => void>()

export function onLyricsWindowChange(listener: (open: boolean) => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function announce(open: boolean) {
  for (const listener of listeners) listener(open)
}

interface Options {
  /** Restored position, when there is one. */
  bounds?: { x: number; y: number; width: number; height: number }
  preload: string
  page: string
  icon: string
  onSaveBounds(bounds: { x: number; y: number; width: number; height: number }): void
}

/** Pull a saved position back onto the nearest display. */
function clampToScreen(saved?: Options['bounds']) {
  const area = screen.getPrimaryDisplay().workArea
  const width = Math.round(
    Math.min(Math.max(saved?.width ?? DEFAULT_SIZE.width, MIN_SIZE.width), area.width),
  )
  const height = Math.round(
    Math.min(Math.max(saved?.height ?? DEFAULT_SIZE.height, MIN_SIZE.height), area.height),
  )
  const x = Math.round(
    Math.min(
      Math.max(saved?.x ?? area.x + (area.width - width) / 2, area.x),
      area.x + area.width - width,
    ),
  )
  const y = Math.round(
    Math.min(
      Math.max(saved?.y ?? area.y + area.height - height - 96, area.y),
      area.y + area.height - height,
    ),
  )
  return { x, y, width, height }
}

/** True when the pointer sits in the corner that must keep working. */
function cursorInTools(): boolean {
  const win = lyricsWindow()
  if (!win) return false
  const [wx, wy] = win.getPosition()
  const [ww] = win.getSize()
  const point = screen.getCursorScreenPoint()
  return (
    point.x >= wx + ww - TOOLS_HIT.width &&
    point.x <= wx + ww &&
    point.y >= wy &&
    point.y <= wy + TOOLS_HIT.height
  )
}

/**
 * Keep click-through honest while locked.
 *
 * `setIgnoreMouseEvents(true, { forward: true })` forwards moves but not leaves,
 * so a renderer that shows controls on hover would never learn the pointer is
 * gone. Polling the real cursor fixes that, and gives the corner its clicks.
 *
 * Same technique as lx-music-desktop's lyric window (Apache-2.0).
 */
function startCursorWatch() {
  stopCursorWatch()
  cursorTimer = setInterval(() => {
    const win = lyricsWindow()
    if (!win || !locked) return
    win.setIgnoreMouseEvents(!cursorInTools(), { forward: true })
  }, 200)
  cursorTimer.unref?.()
}

function stopCursorWatch() {
  if (!cursorTimer) return
  clearInterval(cursorTimer)
  cursorTimer = undefined
}

function applyLock(value: boolean) {
  locked = value
  const win = lyricsWindow()
  if (win) {
    win.setIgnoreMouseEvents(value, { forward: true })
    // The bar hides controls it can no longer receive.
    win.webContents.send('lyrics-locked', value)
  }
  if (value) startCursorWatch()
  else stopCursorWatch()
}

/**
 * A frameless, transparent, always-on-top strip that floats above other apps.
 *
 * Kept out of the dock and the window list: it is an accessory the user summons,
 * not a place to work. It never takes focus, so clicking into a browser behind
 * it keeps that browser's caret where it was.
 */
export function createLyricsWindow(options: Options): BrowserWindow {
  if (lyricsWin && !lyricsWin.isDestroyed()) return lyricsWin

  const size = clampToScreen(options.bounds)

  lyricsWin = new BrowserWindow({
    show: false,
    ...size,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    useContentSize: true,
    frame: false,
    transparent: true,
    hasShadow: false,
    // Must stay true while vibrancy is on: the vibrancy layer is a plain
    // rectangle painted by the window server, and CSS `border-radius` cannot
    // clip it. Only AppKit's own corner rounding reaches that layer.
    roundedCorners: true,
    // Only ever resized through the app, never by dragging its edge.
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: 'Cloud4Mac Lyrics',
    backgroundColor: '#00000000',
    // The ONLY way a window can sit over another app's full-screen Space on
    // macOS is to be an NSPanel. A plain NSWindow cannot join that Space at all.
    // It costs the app its activation policy, which is why every show path also
    // calls app.dock.show() to take the Dock tile and Cmd-Tab entry back.
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: options.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  })

  lyricsWin.setMenu(null)
  applyVibrancy(lyricsWin)
  // Float above full-screen apps too, which `alwaysOnTop` alone does not do.
  lyricsWin.setAlwaysOnTop(true, 'screen-saver')
  lyricsWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  if (process.platform === 'darwin') lyricsWin.setWindowButtonVisibility(false)

  const scheduleSave = () => {
    // Moving fires many events; write once the drag settles.
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (!lyricsWin || lyricsWin.isDestroyed()) return
      const [wx, wy] = lyricsWin.getPosition()
      const [ww, wh] = lyricsWin.getSize()
      options.onSaveBounds({ x: wx, y: wy, width: ww, height: wh })
    }, 500)
  }
  lyricsWin.on('moved', scheduleSave)

  // Only our own page may navigate; anything else opens in the real browser.
  lyricsWin.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  lyricsWin.loadFile(options.page).catch(() => {})

  lyricsWin.once('ready-to-show', () => {
    if (!lyricsWin || lyricsWin.isDestroyed()) return
    lyricsWin.showInactive()
    // Creating a second, non-activating window can make macOS reclassify the
    // process as an accessory, which drops the Dock tile and Cmd-Tab entry.
    // `app.dock.show()` is the only public API that asks for it back.
    if (process.platform === 'darwin' && app.dock) void app.dock.show()
    // The level set before the window existed does not always survive the
    // accessory round trip, so ask again now that it is on screen.
    lyricsWin.setAlwaysOnTop(true, 'screen-saver')
    startTopLoop()
    lyricsWin.blur()
    lyricsWin.webContents.send('lyrics-state', latest)
    lyricsWin.webContents.send('lyrics-locked', locked)
    lyricsWin.webContents.send('lyrics-appearance', appearance)
    lyricsWin.webContents.send('lyrics-background-image', customImage)
    if (locked) applyLock(true)
    announce(true)
  })
  lyricsWin.on('closed', () => {
    lyricsWin = null
    stopTopLoop()
    stopCursorWatch()
    announce(false)
  })
  return lyricsWin
}

export function lyricsWindow(): BrowserWindow | null {
  return lyricsWin && !lyricsWin.isDestroyed() ? lyricsWin : null
}

export function showLyricsWindow(options: Options) {
  const existing = lyricsWindow()
  if (existing) {
    existing.showInactive()
    if (process.platform === 'darwin' && app.dock) void app.dock.show()
    existing.setAlwaysOnTop(true, 'screen-saver')
    startTopLoop()
    existing.blur()
    existing.webContents.send('lyrics-state', latest)
    existing.webContents.send('lyrics-locked', locked)
    existing.webContents.send('lyrics-appearance', appearance)
    existing.webContents.send('lyrics-background-image', customImage)
    if (locked) applyLock(true)
    announce(true)
    return
  }
  createLyricsWindow(options)
}

export function hideLyricsWindow() {
  const win = lyricsWindow()
  if (!win) return
  win.hide()
  stopCursorWatch()
  announce(false)
}

export function closeLyricsWindow() {
  const win = lyricsWindow()
  if (win) win.close()
}

export function isLyricsWindowVisible(): boolean {
  const win = lyricsWindow()
  return !!win && win.isVisible()
}

export function lyricsLocked(): boolean {
  return locked
}

export function setLyricsLocked(value: boolean): { open: boolean; locked: boolean } {
  applyLock(value)
  return { open: isLyricsWindowVisible(), locked }
}

/**
 * System vibrancy, not CSS blur.
 *
 * `backdrop-filter` inside a transparent window has nothing to sample — it
 * cannot see the desktop — so it produces a flat wash. Vibrancy is composited
 * by the window server and actually blurs what is behind the window.
 */
function applyVibrancy(win: BrowserWindow) {
  if (process.platform !== 'darwin' || win.isDestroyed()) return
  win.setVibrancy(appearance.blur ? 'under-window' : null)
}

export function lyricAppearance(): LyricAppearance {
  return { ...appearance }
}

/**
 * The user's own background image.
 *
 * Kept out of `LyricAppearance` on purpose: that object is persisted to
 * settings.json on every slider tick, and a base64 PNG there would mean
 * rewriting megabytes while the user drags.
 */
export function lyricBackgroundImage(): string {
  return customImage
}

export function setLyricBackgroundImage(value: string): string {
  customImage = typeof value === 'string' ? value : ''
  const win = lyricsWindow()
  win?.webContents.send('lyrics-background-image', customImage)
  return customImage
}

export function setLyricAppearance(value: Partial<LyricAppearance>): LyricAppearance {
  appearance = {
    scroll: value.scroll !== undefined ? value.scroll === true : appearance.scroll,
    blur: value.blur !== undefined ? value.blur === true : appearance.blur,
    opacity:
      value.opacity !== undefined
        ? Math.min(100, Math.max(20, Math.round(Number(value.opacity) || 0)))
        : appearance.opacity,
    background:
      value.background === 'cover' || value.background === 'custom'
        ? value.background
        : value.background === 'solid'
          ? 'solid'
          : appearance.background,
  }
  const win = lyricsWindow()
  if (win) applyVibrancy(win)
  win?.webContents.send('lyrics-appearance', appearance)
  return { ...appearance }
}

export function lyricsWindowState(): { open: boolean; locked: boolean } {
  return { open: isLyricsWindowVisible(), locked }
}

/** Push a new state to the bar; a hidden bar still updates its cached copy. */
export function pushLyricsState(state: DesktopLyricState) {
  latest = state
  const win = lyricsWindow()
  if (win && win.isVisible()) win.webContents.send('lyrics-state', state)
}

/** The page to load: the packaged build ships it next to the main page. */
export function lyricsPagePath(dirname: string): string {
  return join(dirname, '../renderer/lyrics.html')
}
