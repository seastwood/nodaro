import { Capacitor } from '@capacitor/core'
import type { SlideHtml } from './printNote'

/**
 * What a presentation (components/Present.tsx) tells whoever goes along with it, and what they can ask of it.
 * Plain data both ways, so it can be another window or, one day, another device.
 */
export type Point = { x: number; y: number }
export type Tool = 'dot' | 'pen' | null

export interface PresentState {
  name: string
  /** the slide that's on, from 0, and how many there are */
  at: number
  count: number
  slide: SlideHtml | null
  next: SlideHtml | null
  /** the size of the window the slides are in */
  screen: { w: number; h: number }
  tool: Tool
  dark: boolean
  /** the red dot, and what's drawn on this slide: in shares of the screen */
  dot: Point | null
  ink: Point[][]
  /** when it began (ms) */
  started: number
  full: boolean
}

export type PresentCommand =
  | { do: 'go'; to: number }
  | { do: 'dark'; on: boolean }
  | { do: 'tool'; tool: Tool }
  | { do: 'dot'; at: Point | null }
  /** a point on the line being drawn; `start`: a new line */
  | { do: 'draw'; at: Point; start?: boolean }
  | { do: 'wipe' }
  | { do: 'stop' }

/** A second window makes sense: a computer, in a browser. */
export const canOpenSpeakerWindow = () => !Capacitor.isNativePlatform() && Boolean(window.matchMedia?.('(pointer: fine) and (min-width: 700px)').matches)

/** An empty window that looks like the app (null: blocked). `ready`: its styles are in. */
export function openSpeakerWindow(name: string): { window: Window; ready: Promise<void> } | null {
  const w = window.open('', 'nodaro-speaker', 'popup,width=1100,height=720')
  if (!w) return null
  const d = w.document
  d.title = `Speaker notes: ${name}`
  // (one left from before the page was loaded again is used once more)
  d.head.querySelectorAll('link, style').forEach((x) => x.remove())
  d.body.replaceChildren()
  const { documentElement: from } = document
  for (const a of from.attributes) d.documentElement.setAttribute(a.name, a.value)
  const loads: Promise<unknown>[] = []
  for (const el of document.querySelectorAll<HTMLLinkElement | HTMLStyleElement>('link[rel="stylesheet"], style')) {
    const copy = d.importNode(el, true)
    if (el instanceof HTMLLinkElement) {
      ;(copy as HTMLLinkElement).href = el.href
      loads.push(new Promise((done) => ((copy.onload = done), (copy.onerror = done))))
    }
    d.head.append(copy)
  }
  w.focus()
  return { window: w, ready: Promise.race([Promise.all(loads), new Promise((r) => setTimeout(r, 4000))]).then(() => undefined) }
}
