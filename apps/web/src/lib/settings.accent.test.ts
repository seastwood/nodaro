import { expect, it } from 'vitest'
import { accentVars } from './settings'

it('puts readable text on an accent colour of your own', () => {
  expect(accentVars('#1e3a8a', false)['--on-accent']).toBe('#ffffff')
  expect(accentVars('#e0a100', false)['--on-accent']).toBe('#1c1c1e')
  expect(accentVars('#ffc83d', true)['--on-accent']).toBe('#1c1c1e')
})
