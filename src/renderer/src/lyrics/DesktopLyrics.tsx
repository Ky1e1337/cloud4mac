import { useEffect, useState } from 'react'
import { Lock, LockOpen, X } from 'lucide-react'
import { EMPTY_LYRIC_STATE, type DesktopLyricState } from '../../../shared/desktop-lyrics'
import { setUiLanguage, t } from '../../../shared/ui-language'

/**
 * The floating lyric strip.
 *
 * It owns almost no state: the main window decides what line is being sung and
 * pushes it here. Locked means the window is click-through, so the bar stops
 * asking for clicks and keeps only the unlock corner — the main process makes
 * that corner receivable again.
 */
export function DesktopLyrics() {
  const [state, setState] = useState<DesktopLyricState>(EMPTY_LYRIC_STATE)
  const [locked, setLocked] = useState(false)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    // The bar is a separate document, so it needs the language set again.
    void window.together.desktopInfo().then((info) => {
      setUiLanguage(info.resolvedLanguage)
      document.documentElement.lang = info.resolvedLanguage
    })
    const stopState = window.together.onLyricsState(setState)
    const stopLocked = window.together.onLyricsLocked(setLocked)
    void window.together.lyricsWindow().then((info) => setLocked(info.locked))
    return () => {
      stopState()
      stopLocked()
    }
  }, [])

  async function toggleLock() {
    const info = await window.together.setLyricsLocked(!locked)
    setLocked(info.locked)
  }

  const hasLine = !!state.current
  // Nothing playing yet: say so instead of showing an empty strip.
  const primary = hasLine
    ? state.current
    : state.title
      ? t('desktopLyrics.waitingForVocals')
      : t('desktopLyrics.nothingPlaying')

  return (
    <div
      className={`desktop-lyrics${locked ? ' is-locked' : ''}${state.playing ? '' : ' is-paused'}`}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      // Dragging is a CSS region; the buttons opt out of it below.
      style={{ WebkitAppRegion: locked ? 'no-drag' : 'drag' } as React.CSSProperties}
    >
      <div className="desktop-lyrics-body">
        <p className="desktop-lyrics-line" aria-live="polite">
          {primary}
        </p>
        {hasLine && state.translation && (
          <p className="desktop-lyrics-translation">{state.translation}</p>
        )}
        {state.next && <p className="desktop-lyrics-next">{state.next}</p>}
      </div>

      <div className="desktop-lyrics-rail" aria-hidden="true">
        <span style={{ width: `${Math.round(Math.max(0, Math.min(1, state.progress)) * 100)}%` }} />
      </div>

      {/*
        Locked: only the unlock corner stays. Everything else would be dead
        pixels over somebody else's window. Unlocked: the full set appears on
        hover so the strip stays clean while reading.
      */}
      {(locked || hovered) && (
        <div
          className="desktop-lyrics-tools"
          style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
        >
          <button
            type="button"
            className="desktop-lyrics-btn"
            title={locked ? t('desktopLyrics.unlock') : t('desktopLyrics.lock')}
            aria-label={locked ? t('desktopLyrics.unlock') : t('desktopLyrics.lock')}
            aria-pressed={locked}
            onClick={() => void toggleLock()}
          >
            {locked ? <Lock size={13} /> : <LockOpen size={13} />}
          </button>
          {!locked && (
            <button
              type="button"
              className="desktop-lyrics-btn"
              title={t('desktopLyrics.close')}
              aria-label={t('desktopLyrics.close')}
              onClick={() => void window.together.closeLyricsWindow()}
            >
              <X size={13} />
            </button>
          )}
        </div>
      )}
    </div>
  )
}
