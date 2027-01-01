import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../lib/workspace', async () => {
  const { Store } = await import('../lib/store')
  return { unlockedFolders: new Store({ ids: new Set<string>() }) }
})
const calls = vi.hoisted(() => ({ list: [] as { method: string; path: string; body: unknown }[], answer: (_path: string): unknown => ({}) }))
vi.mock('../lib/workspaceApi', async () => {
  const { Store } = await import('../lib/store')
  return {
    q: encodeURIComponent,
    unlockState: new Store({ token: 't', until: 1 }),
    wapi: async (method: string, path: string, body?: unknown) => (calls.list.push({ method, path, body }), calls.answer(path)),
    rememberedWithFaceId: () => false,
  }
})
vi.mock('../lib/aiStart', () => ({ startNow: vi.fn() }))
vi.mock('../lib/aiQueue', () => ({ refreshAfterChange: vi.fn() }))
import { reviewing } from '../lib/review'
import { ReviewChanges } from './ReviewChanges'

const review = {
  text: 'Fix it',
  status: 'done',
  project: { id: 'p1', name: 'App' },
  commits: [{ repo: null, hash: 'abcdef1234', branch: 'main', pushed: false, pr: false, url: null, subject: 'Fix a', body: '', at: null, cut: false, diff: 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1,2 +1,2 @@\n same\n-old\n+new\n' }],
  pushes: [{ repo: null, branch: 'main', hashes: ['abcdef1234'], along: [{ hash: '9999999aaa', subject: 'Earlier' }] }],
}
let root: Root
beforeEach(async () => {
  localStorage.clear()
  calls.list = []
  calls.answer = (p) => (p.includes('/comments') ? { sent: 'ready' } : p.includes('/approve') ? { said: 'Pushed to main.' } : review)
  await open()
})
afterEach(() => act(() => root.unmount()))
async function open() {
  root = createRoot(document.createElement('div'))
  await act(async () => root.render(<ReviewChanges task="note01:task01" />))
}
const el = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!
const type = (box: HTMLTextAreaElement, text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', { bubbles: true }))
  })

describe('ReviewChanges', () => {
  it('a comment on a line is kept when closed, and sent with where it is', async () => {
    act(() => el('[aria-label="Comment on removed line 2"]').click())
    type(el<HTMLTextAreaElement>('.review-comment textarea'), 'Keep this')
    act(() => root.unmount())
    await open()
    expect(el<HTMLTextAreaElement>('.review-comment textarea').value).toBe('Keep this')
    const send = el<HTMLButtonElement>('.review-send button')
    expect(send.textContent).toContain('Send 1 comment to AI')
    reviewing.set({ ref: 'note01:task01' })
    await act(async () => send.click())
    expect(calls.list.at(-1)).toMatchObject({ method: 'POST', body: { general: '', comments: [{ hash: 'abcdef1234', path: 'a.ts', line: 2, old: true, code: 'old', text: 'Keep this' }] } })
    expect(calls.list.at(-1)!.path).toContain('/api/ai/review/comments?task=note01%3Atask01')
    expect(reviewing.get().ref).toBeNull()
    expect(localStorage.getItem('nodaro.reviewDrafts')).toBe('{}')
  })
  it('says what goes along, and approves exactly what it shows', async () => {
    expect(el('.review-push').textContent).toContain('9999999 Earlier')
    await act(async () => el<HTMLButtonElement>('.review-push button').click())
    expect(calls.list.find((c) => c.path.includes('/approve'))?.body).toEqual({ hashes: ['abcdef1234', '9999999aaa'] })
  })
})
