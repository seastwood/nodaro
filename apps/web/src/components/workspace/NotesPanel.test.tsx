// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, it, vi } from 'vitest'
import { createNote } from '@nodaro/core'
import type { Project } from '../../lib/workspaceApi'

const calls = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('../../lib/api', async (original) => ({ ...(await original<object>()), api: calls.api }))
vi.mock('y-indexeddb', () => ({ IndexeddbPersistence: class { on() {} once() {} destroy() {} whenSynced = new Promise(() => {}) } }))
import { workspaceDoc } from '../../lib/workspace'
import { NotesPanel } from './NotesPanel'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
afterEach(() => void (document.body.innerHTML = ''))

it('shows what AI suggests to always remember in this project, to add or not, and can ask for it', async () => {
  const memory = createNote(workspaceDoc, { title: 'Shop – memory', folderId: null })
  const idea = (id: string, of: string) => ({ id, memory: true, name: 'Shop – memory', when: '', steps: '- rule', why: 'Shorter', by: 'Claude', at: 1, replaces: { id: of, title: 'Shop – memory' } })
  calls.api.mockImplementation(async (method: string) => (method === 'GET' ? { ideas: [idea('otheridea', 'anothernote'), idea('thisidea', memory)] } : { noteId: memory }))
  const project: Project = { id: 'p1', name: 'Shop', dir: '/srv/shop', folderId: null, memoryNoteId: memory, keyId: null, createdAt: 1 }
  const send = vi.fn()
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  await act(async () => root.render(<NotesPanel project={project} onOpenNote={() => {}} onSendToAi={send} />))
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)
  expect(document.body.textContent).toContain('AI suggests what it should always know in this project: Shorter')
  await act(async () => button('Tidy up memory')!.click())
  expect(send.mock.calls[0][0]).toContain('suggest_memory')
  await act(async () => button('Add')!.click())
  expect(calls.api).toHaveBeenCalledWith('POST', '/api/skills/ideas/thisidea', { add: true })
  expect(document.body.textContent).toContain('Added.')
  expect(button('Add')).toBeUndefined()
  // another project's notes: not this one's suggestion
  const other = createNote(workspaceDoc, { title: 'Plain – memory', folderId: null })
  await act(async () => root.render(<NotesPanel project={{ ...project, id: 'p2', memoryNoteId: other }} onOpenNote={() => {}} onSendToAi={send} />))
  expect(document.body.textContent).not.toContain('Added.')
  expect(document.querySelector('.ws-memory-idea')).toBeNull()
  await act(async () => root.unmount())
})
