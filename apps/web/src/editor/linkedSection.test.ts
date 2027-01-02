import { describe, expect, it } from 'vitest'
import { section } from './linkedSection'

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
const heading = (level: number, text: string) => ({ ...paragraph(text), type: 'heading', attrs: { level } })

describe('linked note text', () => {
  it('includes the first line even when it is the only paragraph', () => {
    const nodes = [paragraph('One thought')]
    expect(section(nodes, '')).toEqual(nodes)
  })

  it('distinguishes repeated headings', () => {
    const nodes = [heading(2, 'Day'), paragraph('One'), heading(2, 'Day'), paragraph('Two')]
    expect(section(nodes, 'Day', 1)).toEqual(nodes.slice(2))
  })

  it('matches a copied heading around a chip, keeps subheadings and stops at a peer', () => {
    const title = { ...heading(2, 'Parts'), content: [{ type: 'noteLink', attrs: { title: 'Guide' } }, ...paragraph('  Parts   list').content] }
    const nodes = [paragraph('Title'), title, heading(3, 'Sizes'), paragraph('Small'), heading(2, 'More')]
    expect(section(nodes, 'Parts list')).toEqual(nodes.slice(1, 4))
    expect(section(nodes, 'Missing')).toBeNull()
  })
})
