import type { Section } from './view.js'
export interface Spread<S = Section> {
  left?: S
  right?: S
  center?: S
}
export function inOrder<S>(spread: Spread<S>, rtl?: boolean): S[]
export function pairPages<S>(sections: S[], o?: { rtl?: boolean; alone?: boolean; wide?: Set<S>; centered?: boolean; from?: number }): Spread<S>[]
