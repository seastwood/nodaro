import { describe, expect, it, vi } from 'vitest'
import { ADD_TODO, MAKE_3D, chooseRoute } from '../src/askTools'
import { toolPickOf } from '../src/agents'

const aiPicking = (pick: { name: string; args: Record<string, unknown> } | null) => ({ pickTool: vi.fn(async (_q: unknown, _tools: unknown) => (pick ? { ...pick, agent: 'qwen3-coder' } : null)) })
const note = { noteChat: true, history: [] }

describe('chooseRoute', () => {
  it('obeys commands without asking the AI', async () => {
    const ai = aiPicking(null)
    expect(await chooseRoute(ai, '/3d a phone stand', note)).toEqual({ kind: 'model3d', request: 'a phone stand', by: 'command' })
    expect(await chooseRoute(ai, '/todo order bearings', note)).toEqual({ kind: 'todo', text: 'order bearings', by: 'command' })
    expect(await chooseRoute(ai, '/ask make a 3D model checklist', note)).toEqual({ kind: 'answer', question: 'make a 3D model checklist' })
    expect(ai.pickTool).not.toHaveBeenCalled()
  })
  it('asks nothing for a question (no extra request)', async () => {
    const ai = aiPicking({ name: 'make_3d_model', args: { request: 'x' } })
    expect(await chooseRoute(ai, 'How tall can the robot be?', note)).toEqual({ kind: 'answer', question: 'How tall can the robot be?' })
    expect(ai.pickTool).not.toHaveBeenCalled()
  })
  it('goes where the AI picks for a request', async () => {
    expect(await chooseRoute(aiPicking({ name: 'make_3d_model', args: { request: 'a hook for my desk' } }), 'I need something to hang my headphones on my desk', note)).toEqual({ kind: 'model3d', request: 'a hook for my desk', by: 'qwen3-coder' })
    expect(await chooseRoute(aiPicking({ name: 'add_todo', args: { text: 'Order bearings' } }), 'remind me to order bearings', note)).toEqual({ kind: 'todo', text: 'Order bearings', by: 'qwen3-coder' })
    expect(await chooseRoute(aiPicking(null), 'summarize the meeting', note)).toEqual({ kind: 'answer', question: 'summarize the meeting' })
  })
  it('offers add_todo only in a note’s chat', async () => {
    const ai = aiPicking({ name: 'add_todo', args: { text: 'x' } })
    expect(await chooseRoute(ai, 'remind me to call Sam', { noteChat: false, history: [] })).toEqual({ kind: 'answer', question: 'remind me to call Sam' })
    expect(ai.pickTool.mock.calls[0][1]).toEqual([MAKE_3D])
    expect(await chooseRoute(aiPicking(null), '/todo call Sam', { noteChat: false, history: [] })).toMatchObject({ kind: 'answer' })
  })
  it('offers both in a note’s chat', async () => {
    const ai = aiPicking(null)
    await chooseRoute(ai, 'make a bracket', note)
    expect(ai.pickTool.mock.calls[0][1]).toEqual([MAKE_3D, ADD_TODO])
  })
})

describe('toolPickOf', () => {
  it('takes only tools offered, with arguments as an object', () => {
    expect(toolPickOf('make_3d_model', '{"request":"a gear"}', [MAKE_3D])).toEqual({ name: 'make_3d_model', args: { request: 'a gear' } })
    expect(toolPickOf('delete_everything', {}, [MAKE_3D])).toBeNull()
    expect(toolPickOf('make_3d_model', 'not json', [MAKE_3D])).toBeNull()
  })
})
