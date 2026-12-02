/**
 * Pausing when the headphones are pulled out.
 *
 * macOS does not tell an app that a headphone was unplugged; it tells it that
 * the set of output devices changed. iTunes, Apple Music and Spotify all treat
 * the narrower event "the output fell back to the built-in speaker" as a cue to
 * pause, and none of them resume when something is plugged back in — resuming
 * would start music in whatever room the laptop happens to be in.
 *
 * NetEase's Windows client has the same observer (`orpheus::AudioDeviceChangeObserver`
 * in `cloudmusic.dll`), but its exact semantics are not recoverable from the
 * binary, so this follows the convention rather than claiming to match it.
 *
 * No network, no player, no React: `decide` is a pure function of two device
 * lists, so it can be tested without a real audio device.
 */

export interface OutputDevice {
  deviceId: string
  label: string
}

/** Labels that mean "this is the machine's own output, not headphones". */
const BUILT_IN = [
  'built-in',
  'built in',
  'internal',
  'macbook',
  'imac',
  'virtual',
  '内建',
  '内置',
  '内置扬声器',
  'mac 扬声器',
  '扬声器',
] as const

function isBuiltIn(device: OutputDevice): boolean {
  const label = device.label.toLowerCase()
  // An empty label carries no information; treat it as built-in only when it is
  // also the default sink, which the caller signals by passing it alone.
  if (!label) return false
  return BUILT_IN.some((marker) => label.includes(marker))
}

export type DeviceChangeAction = 'pause' | 'resume' | 'ignore'

/**
 * What to do after the output device list changed.
 *
 * - `before` had at least one non-built-in output and `after` has none: the
 *   person just unplugged something. Pause.
 * - `after` gained a non-built-in output that `before` did not have: something
 *   was plugged in. Deliberately ignored — see the note above.
 * - No labels to classify with: ignore. Guessing here would pause the music on a
 *   Bluetooth device list refresh, which is worse than missing one unplug.
 */
export function decide(before: OutputDevice[], after: OutputDevice[]): DeviceChangeAction {
  if (!before.length || !after.length) return 'ignore'

  const externalBefore = before.filter((device) => !isBuiltIn(device))
  const externalAfter = after.filter((device) => !isBuiltIn(device))

  // Without labels on either side there is no way to tell a headphone from a
  // speaker, so nothing is inferred.
  if (before.every((d) => !d.label) && after.every((d) => !d.label)) return 'ignore'

  if (externalBefore.length > 0 && externalAfter.length === 0) return 'pause'
  return 'ignore'
}

/** Reads the current output devices, tolerating an unsupported environment. */
export async function outputDevices(): Promise<OutputDevice[]> {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices
      .filter((device) => device.kind === 'audiooutput')
      .map((device) => ({ deviceId: device.deviceId, label: device.label }))
  } catch {
    return []
  }
}

/**
 * Calls `onPause` when the output falls back to the built-in speaker.
 * Returns a function that stops watching.
 */
export function watchOutputDevices(
  onPause: () => void,
  onChange?: (action: DeviceChangeAction) => void,
): () => void {
  if (!navigator.mediaDevices?.addEventListener) return () => {}

  let previous: OutputDevice[] | null = null
  let disposed = false

  void outputDevices().then((devices) => {
    if (!disposed) previous = devices
  })

  const listener = async () => {
    const next = await outputDevices()
    if (disposed) return
    const action = previous ? decide(previous, next) : 'ignore'
    previous = next
    onChange?.(action)
    if (action === 'pause') onPause()
  }

  navigator.mediaDevices.addEventListener('devicechange', listener)
  return () => {
    disposed = true
    navigator.mediaDevices.removeEventListener('devicechange', listener)
  }
}
