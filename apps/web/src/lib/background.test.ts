import { describe, expect, it } from 'vitest'
import { backgroundVars } from './background'
import { contrast, parseColor } from './contrast'

const rgb = (c: string) => parseColor(c)!.rgb

describe('backgroundVars', () => {
  it('keeps text readable on any picked colour, in light and dark', () => {
    for (const color of ['#000000', '#ffffff', '#ff0000', '#ffff00', '#0000ff', '#00ff88', '#808080'])
      for (const [dark, text, muted] of [[false, '#1c1c1e', '#7a7670'], [true, '#f2f2f7', '#98989f']] as const) {
        const v = backgroundVars(color, dark, muted)
        for (const k of ['--bg', '--panel', '--paper']) {
          expect(contrast(rgb(text), rgb(v[k])), `${color} ${k} dark=${dark}`).toBeGreaterThan(7)
          expect(contrast(rgb(v['--muted']), rgb(v[k])), `${color} muted on ${k} dark=${dark}`).toBeGreaterThan(4)
        }
      }
  })
  it('ignores what isn’t a colour', () => expect(backgroundVars('red;}', false, '#777777')).toEqual({}))
})
