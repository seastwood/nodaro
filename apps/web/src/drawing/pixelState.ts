import { Store, safeLocalGet, safeLocalSet, useStore } from '../lib/store'

/** The tools a sprite is drawn with (PixelTools.tsx), apart from the notes' pens. Kept on this device. */
export type PixelTool = 'pencil' | 'eraser' | 'fill' | 'pick' | 'select'
export interface PixelState {
  tool: PixelTool
  previousTool: PixelTool
  color: string
  /** the pencil's and eraser's side, in pixels */
  brush: number
  /** lines between the pixels */
  lines: boolean
}
const KEY = 'nodaro.pixels'
const START: PixelState = { tool: 'pencil', previousTool: 'pencil', color: '#1d2b53', brush: 1, lines: true }
export const pixelState = new Store<PixelState>({ ...START, ...safeLocalGet<Partial<PixelState>>(KEY, {}) })
pixelState.subscribe(() => safeLocalSet(KEY, pixelState.get()))
export const usePixels = <S,>(select: (s: PixelState) => S) => useStore(pixelState, select)

export function selectPixelTool(tool: PixelTool) {
  const now = pixelState.get().tool
  if (now !== tool) pixelState.set({ tool, previousTool: now })
}
/** a colour is for drawing with: the eraser and the picker make way for the pencil */
export function setPixelColor(color: string) {
  const { tool } = pixelState.get()
  if (tool === 'eraser' || tool === 'pick') selectPixelTool('pencil')
  pixelState.set({ color })
}
/** the Pencil's double-tap */
export function switchPixelTool(to: 'eraser' | 'previous') {
  const { tool, previousTool } = pixelState.get()
  if (to === 'previous') selectPixelTool(previousTool)
  else selectPixelTool(tool !== 'eraser' ? 'eraser' : previousTool === 'eraser' ? 'pencil' : previousTool)
}
