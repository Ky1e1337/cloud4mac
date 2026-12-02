import { describe, expect, it } from 'vitest'
import { decide, type OutputDevice } from '../src/renderer/src/audio-devices'

const speaker: OutputDevice = { deviceId: 'sp', label: 'MacBook Pro Speakers' }
const airpods: OutputDevice = { deviceId: 'ap', label: 'AirPods Pro' }
const wired: OutputDevice = { deviceId: 'wd', label: 'External Headphones' }
const bt: OutputDevice = { deviceId: 'bt', label: 'WH-1000XM5' }

describe('headphone unplug', () => {
  it('pauses when the last external output disappears', () => {
    expect(decide([speaker, wired], [speaker])).toBe('pause')
  })

  it('pauses when only the headphones were connected', () => {
    expect(decide([airpods], [speaker])).toBe('pause')
  })

  it('does not pause for a Bluetooth device dropping while wired remains', () => {
    expect(decide([speaker, bt, wired], [speaker, wired])).toBe('ignore')
  })

  it('does not resume when something is plugged in', () => {
    expect(decide([speaker], [speaker, airpods])).toBe('ignore')
  })

  it('ignores a change that keeps an external output', () => {
    expect(decide([speaker, airpods], [speaker, bt])).toBe('ignore')
  })

  it('ignores an empty list on either side', () => {
    expect(decide([], [speaker])).toBe('ignore')
    expect(decide([speaker], [])).toBe('ignore')
  })

  it('does nothing when the devices carry no labels', () => {
    const a: OutputDevice = { deviceId: 'x', label: '' }
    const b: OutputDevice = { deviceId: 'y', label: '' }
    expect(decide([a], [b])).toBe('ignore')
  })

  it('recognises a localised built-in speaker label', () => {
    const zh: OutputDevice = { deviceId: 'sp', label: '内置扬声器' }
    expect(decide([zh, airpods], [zh])).toBe('pause')
  })
})

describe('labels seen on this machine', () => {
  // Captured from enumerateDevices() with speaker-selection granted.
  const defAirpods: OutputDevice = { deviceId: 'default', label: 'Default - AirPods (Bluetooth)' }
  const airpodsOut: OutputDevice = { deviceId: '5b28', label: 'AirPods (Bluetooth)' }
  const macSpeakers: OutputDevice = { deviceId: '229e', label: 'MacBook Air扬声器 (Built-in)' }
  const defSpeakers: OutputDevice = { deviceId: 'default', label: 'Default - MacBook Air扬声器 (Built-in)' }
  const weMeet: OutputDevice = { deviceId: 'e716', label: 'WeMeet Audio Device (Virtual)' }

  it('pauses when AirPods are unplugged and only built-in remains', () => {
    const before = [defAirpods, airpodsOut, macSpeakers, weMeet]
    const after = [defSpeakers, macSpeakers, weMeet]
    expect(decide(before, after)).toBe('pause')
  })

  it('does not treat a virtual device as headphones', () => {
    const before = [defSpeakers, macSpeakers, weMeet]
    const after = [defSpeakers, macSpeakers]
    expect(decide(before, after)).toBe('ignore')
  })

  it('does not pause when plugging AirPods in', () => {
    const before = [defSpeakers, macSpeakers, weMeet]
    const after = [defAirpods, airpodsOut, macSpeakers, weMeet]
    expect(decide(before, after)).toBe('ignore')
  })
})
