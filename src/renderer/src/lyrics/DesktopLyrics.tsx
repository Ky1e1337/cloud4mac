import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Lock, LockOpen, Pause, Play, Settings2, SkipBack, SkipForward, X } from 'lucide-react'
import {
  DEFAULT_APPEARANCE,
  EMPTY_LYRIC_STATE,
  type DesktopLyricState,
  type LyricAppearance,
} from '../../../shared/desktop-lyrics'
import { setUiLanguage, t } from '../../../shared/ui-language'

/**
 * The floating lyric bar.
 *
 * Two layouts share one window: a scrolling column (the default) and a single
 * centred line. The data arrives whole from the main window — it owns the song
 * and the parse — so this file only decides how to draw and scroll it.
 *
 * Locked means the window is click-through, so the bar stops asking for clicks
 * and keeps only the unlock corner; the main process makes that corner
 * receivable again.
 */
export function DesktopLyrics() {
  const [state, setState] = useState<DesktopLyricState>(EMPTY_LYRIC_STATE)
  const [look, setLook] = useState<LyricAppearance>(DEFAULT_APPEARANCE)
  const [locked, setLocked] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** The user's own background, as a data URL; empty when none is set. */
  const [background, setBackground] = useState('')
  const column = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The bar is a separate document, so it needs the language set again.
    void window.together.desktopInfo().then((info) => {
      setUiLanguage(info.resolvedLanguage)
      document.documentElement.lang = info.resolvedLanguage
    })
    const stopState = window.together.onLyricsState(setState)
    const stopLocked = window.together.onLyricsLocked(setLocked)
    const stopLook = window.together.onLyricsAppearance(setLook)
    const stopBackground = window.together.onLyricsBackground(setBackground)
    void window.together.lyricsBackground().then(setBackground)
    void window.together.lyricsAppearance().then(setLook)
    void window.together.lyricsWindow().then((info) => setLocked(info.locked))
    return () => {
      stopState()
      stopLocked()
      stopLook()
    }
  }, [])

  // Keep the line being sung in the middle of the column.
  useLayoutEffect(() => {
    const box = column.current
    if (!box || !look.scroll) return
    const line = box.querySelector<HTMLElement>(`[data-line="${state.activeIndex}"]`)
    if (!line) {
      if (state.activeIndex < 0) box.scrollTo({ top: 0 })
      return
    }
    const top =
      box.scrollTop +
      line.getBoundingClientRect().top -
      box.getBoundingClientRect().top -
      (box.clientHeight - line.clientHeight) / 2
    box.scrollTo({
      top,
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
        ? 'instant'
        : 'smooth',
    })
  }, [state.activeIndex, state.songId, look.scroll])

  async function toggleLock() {
    const info = await window.together.setLyricsLocked(!locked)
    setLocked(info.locked)
  }

  async function update(patch: Partial<LyricAppearance>) {
    const next = await window.together.setLyricsAppearance(patch)
    setLook(next)
  }

  async function pickBackground() {
    const result = await window.together.pickLyricsBackground()
    // The main process pushes the new image; nothing to set here unless the
    // pick failed, in which case the previous one stays.
    if (result.image !== undefined) setBackground(result.image)
  }

  async function clearBackground() {
    const result = await window.together.clearLyricsBackground()
    if (result.image !== undefined) setBackground(result.image)
  }

  // The card is a window drag region, and Electron drops every mouse event on
  // those — so `onMouseEnter` never fires and hover could not be tracked in JS.
  // The controls are therefore always rendered and revealed by CSS `:hover`,
  // which is resolved by the renderer rather than by the dropped input events.
  const hasLine = !!state.current
  const primary = hasLine
    ? state.current
    : state.title
      ? t('desktopLyrics.waitingForVocals')
      : t('desktopLyrics.nothingPlaying')

  return (
    <div
      className={`desktop-lyrics${locked ? ' is-locked' : ''}${state.playing ? '' : ' is-paused'}${
        look.background === 'cover' || look.background === 'custom' ? ' has-cover' : ''
      }`}
      style={
        {
          // NOT a drag region. Electron swallows every mouse event over an
          // app-region drag area, so a whole-card drag area meant `:hover`
          // never resolved and the controls never appeared. Dragging is
          // handled by the thin bar below instead.
          // The card's own alpha; system vibrancy sits behind it.
          '--lyric-opacity': String(look.opacity / 100),
          '--lyric-blur': look.blur ? 'blur(18px) saturate(1.2)' : 'none',
          // Only meaningful in `cover` / `custom` mode; harmless otherwise.
          '--lyric-cover':
            look.background === 'custom'
              ? background
                ? `url("${background}")`
                : 'none'
              : state.cover
                ? `url("${state.cover}")`
                : 'none',
        } as React.CSSProperties
      }
    >
      {/* The only draggable part: a strip along the top edge. Everything else
          stays interactive so hover and the controls work. */}
      {!locked && <div className="desktop-lyrics-dragbar" aria-hidden="true" />}

      <div className="desktop-lyrics-body">
        {look.scroll && state.lines.length > 0 ? (
          <div className="desktop-lyrics-column" ref={column}>
            {state.lines.map((line) => (
              <p
                key={`${line.time}-${line.index}`}
                data-line={line.index}
                className={`desktop-lyrics-item${
                  line.index === state.activeIndex ? ' is-active' : ''
                }${line.index < state.activeIndex ? ' is-past' : ''}`}
              >
                {line.text}
                {line.translation && (
                  <small className="desktop-lyrics-item-translation">{line.translation}</small>
                )}
              </p>
            ))}
          </div>
        ) : (
          <>
            <p className="desktop-lyrics-line" aria-live="polite">
              {primary}
            </p>
            {hasLine && state.translation && (
              <p className="desktop-lyrics-translation">{state.translation}</p>
            )}
            {state.next && <p className="desktop-lyrics-next">{state.next}</p>}
          </>
        )}
      </div>

      <div className="desktop-lyrics-rail" aria-hidden="true">
        <span style={{ width: `${Math.round(Math.max(0, Math.min(1, state.progress)) * 100)}%` }} />
      </div>

      {settingsOpen && !locked && (
        <div
          className="desktop-lyrics-settings"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="lyric-setting-row">
            <label className="lyric-setting">
              <input
                type="checkbox"
                checked={look.scroll}
                onChange={(event) => void update({ scroll: event.target.checked })}
              />
              <span>{t('desktopLyrics.scrollMode')}</span>
            </label>
            <label className="lyric-setting">
              <input
                type="checkbox"
                checked={look.blur}
                onChange={(event) => void update({ blur: event.target.checked })}
              />
              <span>{t('desktopLyrics.blur')}</span>
            </label>
          </div>
          <label className="lyric-setting">
            <span>{t('desktopLyrics.opacity')}</span>
            <input
              type="range"
              min={20}
              max={100}
              step={1}
              value={look.opacity}
              onChange={(event) => void update({ opacity: Number(event.target.value) })}
            />
            <small>{look.opacity}%</small>
          </label>
          <div className="lyric-setting lyric-setting-row">
            <label className="lyric-setting">
              <span>{t('desktopLyrics.background')}</span>
              <select
                value={look.background}
                onChange={(event) => {
                  const next = event.target.value as LyricAppearance['background']
                  void update({ background: next })
                  // Picking "custom" with nothing chosen yet should lead straight
                  // to the file dialog instead of showing an unchanged card.
                  if (next === 'custom' && !background) void pickBackground()
                }}
              >
                <option value="solid">{t('desktopLyrics.backgroundSolid')}</option>
                <option value="cover">{t('desktopLyrics.backgroundCover')}</option>
                <option value="custom">{t('desktopLyrics.backgroundCustom')}</option>
              </select>
            </label>
            {look.background === 'custom' && (
              <>
                <button
                  type="button"
                  className="desktop-lyrics-link"
                  title={t('desktopLyrics.chooseBackground')}
                  onClick={() => void pickBackground()}
                >
                  {t('desktopLyrics.chooseBackground')}
                </button>
                {background && (
                  <button
                    type="button"
                    className="desktop-lyrics-link"
                    title={t('desktopLyrics.clearBackground')}
                    onClick={() => void clearBackground()}
                  >
                    {t('desktopLyrics.clearBackground')}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {!locked && (
        <div
          className="desktop-lyrics-tools"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <div className="desktop-lyrics-transport">
            <button
              type="button"
              className="desktop-lyrics-btn"
              title={t('desktopLyrics.previous')}
              aria-label={t('desktopLyrics.previous')}
              disabled={!state.canPrevious}
              onClick={() => window.together.lyricsCommand('previous')}
            >
              <SkipBack size={13} />
            </button>
            <button
              type="button"
              className="desktop-lyrics-btn"
              title={state.playing ? t('desktopLyrics.pause') : t('desktopLyrics.play')}
              aria-label={state.playing ? t('desktopLyrics.pause') : t('desktopLyrics.play')}
              onClick={() => window.together.lyricsCommand('toggle')}
            >
              {state.playing ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button
              type="button"
              className="desktop-lyrics-btn"
              title={t('desktopLyrics.next')}
              aria-label={t('desktopLyrics.next')}
              disabled={!state.canNext}
              onClick={() => window.together.lyricsCommand('next')}
            >
              <SkipForward size={13} />
            </button>
          </div>
          <button
            type="button"
            className="desktop-lyrics-btn"
            title={t('desktopLyrics.settings')}
            aria-label={t('desktopLyrics.settings')}
            aria-pressed={settingsOpen}
            onClick={() => setSettingsOpen((open) => !open)}
          >
            <Settings2 size={13} />
          </button>
          <button
            type="button"
            className="desktop-lyrics-btn"
            title={t('desktopLyrics.lock')}
            aria-label={t('desktopLyrics.lock')}
            aria-pressed={false}
            onClick={() => void toggleLock()}
          >
            <LockOpen size={13} />
          </button>
          <button
            type="button"
            className="desktop-lyrics-btn"
            title={t('desktopLyrics.close')}
            aria-label={t('desktopLyrics.close')}
            onClick={() => void window.together.closeLyricsWindow()}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/*
        Locked: only the unlock corner stays. The main process keeps that corner
        clickable even though the rest of the window is click-through.
      */}
      {locked && (
        <div
          className="desktop-lyrics-tools"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            className="desktop-lyrics-btn"
            title={t('desktopLyrics.unlock')}
            aria-label={t('desktopLyrics.unlock')}
            aria-pressed
            onClick={() => void toggleLock()}
          >
            <Lock size={13} />
          </button>
        </div>
      )}
    </div>
  )
}
