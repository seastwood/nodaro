import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { ModelPicker, findModels } from './ModelPicker'

const models = Array.from({ length: 300 }, (_, i) => ({ id: `maker${i % 10}/model-${i}`, detail: i % 2 ? 'free' : '$3 in, $15 out per million tokens', vision: i % 3 === 0 }))

it('finds models by every word, in the name or the details', () => {
  expect(findModels(models, '')).toHaveLength(300)
  expect(findModels(models, 'MODEL-299 free').map((m) => m.id)).toEqual(['maker9/model-299'])
  expect(findModels(models, 'images').every((m) => m.vision)).toBe(true)
  expect(findModels(models, 'nothing like it')).toEqual([])
  const alike = ['x/big-pro', 'x/big', 'y/big'].map((id) => ({ id, detail: '', vision: null }))
  expect(findModels(alike, 'y/big')[0].id).toBe('y/big')
  expect(findModels(alike, 'Big').map((m) => m.id)).toEqual(['x/big', 'y/big', 'x/big-pro'])
})

it('searches a long list and picks from it', async () => {
  const onPick = vi.fn()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => root.render(<ModelPicker models={models} value="gone" onPick={onPick} onType={() => {}} />))
  const opener = host.querySelector<HTMLButtonElement>('.model-picked')!
  expect(opener.textContent).toContain('gone (not found on the server)')
  await act(async () => opener.click())
  expect(host.querySelectorAll('.model-list li')).toHaveLength(60)
  expect(host.textContent).toContain('The first 60 of 300')
  const input = host.querySelector('input')!
  const key = (k: string) => act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true })))
  // Enter with nothing typed takes nothing
  await key('Enter')
  expect(onPick).not.toHaveBeenCalled()
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'model-123')
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(host.querySelectorAll('.model-list li')).toHaveLength(1)
  await key('Enter')
  expect(onPick).toHaveBeenCalledWith(models[123])
  expect(host.querySelector('.model-list')).toBeNull()
  // Escape closes the list only
  const outside = vi.fn()
  window.addEventListener('keydown', outside)
  await act(async () => opener.click())
  await act(async () => void host.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })))
  expect(host.querySelector('.model-list')).toBeNull()
  expect(outside.mock.calls.every(([e]) => e.defaultPrevented)).toBe(true)
  window.removeEventListener('keydown', outside)
  act(() => root.unmount())
  host.remove()
})
