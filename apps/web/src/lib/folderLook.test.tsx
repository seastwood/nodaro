import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { Folder } from 'lucide-react'
import { findEmoji } from './emoji'
import { LOOK_GRADIENTS, TintIcon, TintText, WORKSPACE_COLOR, colorProps, colorValue, folderColor, gradient, gradientEnds, shownEnds } from './folderLook'

// (the real one opens the notes' database)
vi.mock('./workspace', () => ({ useWorkspace: () => ({ workspaceFolder: null }) }))

describe('gradient colours', () => {
  it('reads what it saves, and nothing else', () => {
    expect(gradientEnds(gradient('var(--tc-red)', '#12ab9F'))).toEqual(['var(--tc-red)', '#12ab9F'])
    for (const g of LOOK_GRADIENTS) expect(gradientEnds(g.color)).toHaveLength(2)
    for (const bad of [null, '', 'var(--tc-red)', '#112233', 'gradient(red, blue)', 'gradient(#112233)', 'gradient(#112233, #445566); x', 'gradient(url(x), #445566)'])
      expect(gradientEnds(bad)).toBeNull()
  })

  it('keeps colours of your own readable, and leaves the theme’s as they are', () => {
    const [a, b] = shownEnds(gradient('var(--tc-red)', '#000000'))!
    expect(a).toBe('var(--tc-red)')
    expect(b).toMatch(/^oklch\(from #000000 clamp\(/)
  })

  it('plain colours are unchanged', () => {
    expect(colorProps('var(--tc-red)')).toEqual({ className: '', style: { color: 'var(--tc-red)' } })
    expect(colorProps('#112233').className).toBe(' tc-fixed')
    expect(colorValue('var(--tc-red)')).toBe('var(--tc-red)')
    expect(colorValue(gradient('#112233', '#445566'))).toBeNull()
  })

  it('the Workspace folder has the working colours until it gets its own', () => {
    expect(gradientEnds(folderColor({ id: 'w', color: null }, 'w'))).toEqual(['var(--working)', 'var(--working-glow)'])
    expect(folderColor({ id: 'w', color: 'var(--tc-red)' }, 'w')).toBe('var(--tc-red)')
    expect(folderColor({ id: 'x', color: null }, 'w')).toBeNull()
  })

  it('sets emoji apart in a gradient, whole, and leaves other text alone', () => {
    const parts = (t: string) => findEmoji(t).map((e) => t.slice(e.from, e.to))
    expect(parts('🍕 Recipes 2026 #1 © ❤️ 👩‍💻 🇳🇱 ✌🏽')).toEqual(['🍕', '❤️', '👩‍💻', '🇳🇱', '✌🏽'])
    expect(renderToStaticMarkup(<TintText color={LOOK_GRADIENTS[0].color}>My 🍕 list</TintText>)).toContain('>My <span class="emoji">🍕</span> list</span>')
    expect(renderToStaticMarkup(<TintText color={null}>My 🍕 list</TintText>)).toBe('<span>My 🍕 list</span>')
  })

  it('each icon has a gradient of its own', () => {
    const html = renderToStaticMarkup(
      <>
        <TintIcon icon={Folder} color={WORKSPACE_COLOR} />
        <TintIcon icon={Folder} color={WORKSPACE_COLOR} />
      </>,
    )
    const ids = [...html.matchAll(/<linearGradient id="([\w-]+)"/g)].map((m) => m[1])
    expect(new Set(ids).size).toBe(2)
    for (const id of ids) expect(html).toContain(`url(#${id})`)
  })
})
