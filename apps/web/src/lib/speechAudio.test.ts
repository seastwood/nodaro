import { afterEach, expect, it } from 'vitest'
import { microphoneInUse, speechAudio } from './speechAudio'

const session = { type: 'auto' }
Object.defineProperty(navigator, 'audioSession', { value: session, configurable: true })
afterEach(() => {
  speechAudio(false)
  microphoneInUse(false)
})

it('asks Safari for sound to listen to while something is read, and puts it back', () => {
  speechAudio(true)
  speechAudio(true)
  expect(session.type).toBe('playback')
  speechAudio(false)
  expect(session.type).toBe('auto')
})
it('leaves the microphone alone', () => {
  speechAudio(true)
  microphoneInUse(true)
  expect(session.type).toBe('auto')
  speechAudio(false)
  speechAudio(true)
  expect(session.type).toBe('auto')
  microphoneInUse(false)
  expect(session.type).toBe('playback')
})
