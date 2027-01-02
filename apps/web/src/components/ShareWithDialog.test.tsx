import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import { sharesStore } from '../lib/shares'
import { packageAsk } from '../lib/packageAsk'
import { ShareWithDialog } from './ShareWithDialog'

vi.mock('../lib/settings', () => ({ isSyncConfigured: () => false }))
vi.mock('../lib/api', () => ({ api: vi.fn() }))

it('keeps same-name links distinct, guards creation and offers an independent folder copy', () => {
  const item = { kind: 'folder', id: 'plan' } as const
  const entries = [2, 1].map((n) => ({ id: String(n), createdAt: n, name: 'Sydney' }))
  const before = sharesStore.get()
  sharesStore.set({
    loaded: true,
    people: entries.map((p) => ({ ...p, pools: [p.id], url: '/link/' + p.id, lastSeenAt: null, hasPasscode: p.id === '2' })),
    pools: entries.map((p) => ({ ...p, members: [p.id], items: [item] })),
  })
  const root = createRoot(document.createElement('div'))
  const close = vi.fn()
  try {
    act(() => root.render(<ShareWithDialog item={item} name="Plan" onClose={close} />))
    expect(document.querySelector('.share-pools-pick label')?.textContent).toContain('Sydney · pool 2seen by Sydney · link 2')
    expect(document.querySelectorAll('.share-links li')).toHaveLength(2)
    const input = document.querySelector<HTMLInputElement>('.share-new input')!
    const enter = (name: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submit = document.querySelector<HTMLButtonElement>('.share-new button')!
    enter(' sYdney ')
    expect(submit.disabled).toBe(true)
    expect(document.querySelector('[role=status]')?.textContent).toContain('already has a link')
    enter('Sydney B')
    expect(submit.disabled).toBe(false)
    act(() => Array.from(document.querySelectorAll('button')).find((b) => b.textContent === 'Make an editable copy')!.click())
    expect(close).toHaveBeenCalled()
    expect(packageAsk.get().ask).toEqual({ kind: 'make', folderId: item.id })
  } finally {
    act(() => root.unmount())
    sharesStore.set(before)
    packageAsk.set({ ask: null })
  }
})
