import { useEffect } from 'react'
import { hideKeyboardIfTyping } from '../lib/keyboard'
import { switchPixelTool } from './pixelState'
import { inkUi, switchToPrevious, toggleEraser } from './toolState'

/** Where the Pencil was last seen (hovering or touching), so the palette opens next to it. */
let lastPencil: { x: number; y: number } | null = null

export function usePencilInteractions() {
  useEffect(() => {
    const onPencil = (e: Event) => {
      const d = (e as CustomEvent<{ kind: 'tap' | 'squeeze'; action?: string; x?: number; y?: number }>).detail
      const pos =
        d.x !== undefined && d.y !== undefined ? { x: d.x, y: d.y } : (lastPencil ?? { x: innerWidth / 2, y: innerHeight / 2 })
      const openPalette = () => inkUi.set({ palette: inkUi.get().palette ? null : pos })
      // the Pencil's side button (double-tap or squeeze) means drawing, not typing: put the keyboard away
      hideKeyboardIfTyping()
      if (d.kind === 'squeeze') return openPalette()
      switch (d.action ?? 'switchEraser') {
        case 'switchEraser':
          return inkUi.get().sprite ? switchPixelTool('eraser') : toggleEraser()
        case 'switchPrevious':
          return inkUi.get().sprite ? switchPixelTool('previous') : switchToPrevious()
        case 'showColorPalette':
        case 'showInkAttributes':
          return openPalette()
        default:
          return
      }
    }
    // Remember where the pencil is (hovering or touching) so the palette opens next to it.
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'pen') return
      // a plain variable, not the store: updating the store on every move re-renders the page while writing
      lastPencil = { x: e.clientX, y: e.clientY }
      // (before any drawing sees the touch, so the bottom toolbar never flashes up for it)
      if (!inkUi.get().pencilSeen) inkUi.set({ pencilSeen: true })
    }
    window.addEventListener('nodaro:pencil', onPencil)
    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('pointerdown', onMove, { capture: true, passive: true })
    return () => {
      window.removeEventListener('nodaro:pencil', onPencil)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerdown', onMove, { capture: true })
    }
  }, [])
}
