import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
const wapi = vi.hoisted(() => vi.fn())
vi.mock('../../lib/workspaceApi', async (original) => ({ ...(await original<object>()), wapi }))
import { addDirs, projectUrl, type Project } from '../../lib/workspaceApi'
import { ProjectRepos, RepoPicker } from './ProjectRepos'

let root: Root
let host: HTMLElement
const draw = async (el: React.ReactNode) => {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () => root.render(el))
}
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  wapi.mockReset()
})
const project: Project = { id: 'p1', name: 'Shop', dir: '/home/sam/projects/web', folderId: null, memoryNoteId: null, keyId: null, createdAt: 1 }
const api = { id: 'r1', name: 'api', dir: "/home/sam/it's/api" }

describe('a project’s repositories', () => {
  it('Files and Git let you choose only when there are several', async () => {
    const picked = vi.fn()
    await draw(<RepoPicker project={project} repo={null} onPick={picked} />)
    expect(host.innerHTML).toBe('')
    await act(async () => root.render(<RepoPicker project={{ ...project, repos: [api] }} repo={null} onPick={picked} />))
    const select = host.querySelector('select')!
    expect([...select.options].map((o) => o.textContent)).toEqual(['web (main)', 'api'])
    act(() => {
      select.value = 'r1'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(picked).toHaveBeenCalledWith('r1')
  })

  it('Enter adds a repository without saving the project’s form, and says how it goes', async () => {
    const saved = vi.fn((e: React.FormEvent) => e.preventDefault())
    const changed = vi.fn()
    wapi.mockImplementation(async (m: string) => (m === 'POST' ? { repos: [api], adding: [{ id: 'x1', name: 'docs', state: 'failed', error: 'No such repository' }] } : { repos: [], adding: [] }))
    await draw(
      <form onSubmit={saved}>
        <ProjectRepos project={project} dirs={[]} onChanged={changed} />
      </form>,
    )
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Repository to clone"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'sam/api')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })))
    expect(wapi).toHaveBeenCalledWith('POST', '/api/projects/p1/repos', { clone: 'sam/api', dir: undefined })
    expect(saved).not.toHaveBeenCalled()
    expect(changed).toHaveBeenCalled()
    expect(host.textContent).toContain('No such repository')
    expect(input.value).toBe('')
  })

  it('addresses and Claude’s folders', async () => {
    await draw(null)
    expect(projectUrl('p1', null, 'git')).toBe('/api/projects/p1/git')
    expect(projectUrl('p1', 'r1', 'file', { path: 'a b&c' })).toBe('/api/projects/p1/file?path=a%20b%26c&repo=r1')
    expect(addDirs(project)).toBe('')
    expect(addDirs({ repos: [api] })).toBe(` --add-dir '/home/sam/it'\\''s/api'`)
  })
})
