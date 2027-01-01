import { beforeEach, expect, it, vi } from 'vitest'

const plugin = vi.hoisted(() => ({
  said: (_: { id: number; what: string }) => undefined as void,
  voices: vi.fn(async () => ({ voices: [{ id: 'com.apple.ava', name: 'Ava', lang: 'en-US', default: true }] })),
  speak: vi.fn(async (_: { id: number; text: string }) => undefined),
  cancel: vi.fn(async () => undefined),
  addListener: vi.fn(async (_: string, f: (e: { id: number; what: string }) => void) => void (plugin.said = f)),
}))
const has = vi.hoisted(() => ({ plugin: true }))
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true, isPluginAvailable: () => has.plugin }, registerPlugin: () => plugin }))
import { synth } from './voice'

const utterance = (text: string, more = {}) => {
  const heard: string[] = []
  const u = { text, lang: 'en-US', rate: 1, volume: 1, onstart: () => heard.push('start'), onend: () => heard.push('end'), onerror: (e: { error: string }) => heard.push(e.error), ...more }
  return { u: u as unknown as SpeechSynthesisUtterance, heard }
}
beforeEach(() => {
  has.plugin = true
  plugin.speak.mockClear()
})
const last = () => plugin.speak.mock.calls.at(-1)![0].id

it('has the device’s voices once they’re there', async () => {
  const voice = synth()
  await vi.waitFor(() => expect(voice.getVoices()).toMatchObject([{ voiceURI: 'com.apple.ava', lang: 'en-US', localService: true, default: true }]))
})
it('says when a sentence starts and ends', () => {
  const { u, heard } = utterance('One.')
  synth().speak(u)
  plugin.said({ id: last(), what: 'start' })
  expect(synth().speaking).toBe(true)
  plugin.said({ id: last(), what: 'end' })
  expect(heard).toEqual(['start', 'end'])
  expect(synth().speaking).toBe(false)
})
it('hears nothing more of a sentence that was cut off', () => {
  const one = utterance('One.')
  synth().speak(one.u)
  const id = last()
  synth().cancel()
  plugin.said({ id, what: 'end' })
  const two = utterance('Two.')
  synth().speak(two.u)
  plugin.said({ id, what: 'end' })
  expect([one.heard, two.heard]).toEqual([[], []])
})
it('tells of a call, also between two sentences, and of a voice that failed', async () => {
  const stopped = vi.fn()
  synth().addEventListener!('stopped', stopped)
  const one = utterance('One.')
  synth().speak(one.u)
  plugin.said({ id: last(), what: 'stopped' })
  expect([stopped.mock.calls.length, synth().speaking, one.heard]).toEqual([1, false, []])
  plugin.said({ id: 0, what: 'stopped' })
  expect(stopped).toHaveBeenCalledTimes(2)
  plugin.speak.mockRejectedValueOnce(new Error('no'))
  const two = utterance('Two.')
  synth().speak(two.u)
  await vi.waitFor(() => expect(two.heard).toEqual(['synthesis-failed']))
})
it('needs no silent word', () => {
  const { u, heard } = utterance('.', { volume: 0 })
  synth().speak(u)
  expect(plugin.speak).not.toHaveBeenCalled()
  expect(heard).toEqual(['start', 'end'])
})
it('uses the browser’s voice in an app that has none of its own yet', () => {
  has.plugin = false
  const own = {}
  vi.stubGlobal('speechSynthesis', own)
  expect(synth()).toBe(own)
  vi.unstubAllGlobals()
})
