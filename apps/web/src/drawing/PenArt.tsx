import type { ReactNode } from 'react'
import type { DrawTool } from './toolState'

/**
 * The palette's drawn tools: they stand in the tray with their tips up, and the
 * tip (and a band on the barrel) shows the tool's colour. Colours of the barrels
 * come from the theme (--pen-*, styles/drawing.css). Drawn 36 × 72; the tray cuts
 * off the lower end.
 */
export function PenArt({ tool, color }: { tool: Exclude<DrawTool, 'shape'>; color?: string }) {
  return (
    <svg className="pen-art" viewBox="0 0 36 72" width="36" height="72" aria-hidden="true">
      {ART[tool](color ?? 'currentColor')}
    </svg>
  )
}

/** a barrel from `y` down, lit from the left */
function Barrel({ y, x = 9, w = 18 }: { y: number; x?: number; w?: number }) {
  return (
    <>
      <rect className="pen-body" x={x} y={y} width={w} height={80 - y} rx="3" />
      <rect className="pen-side" x={x + w * 0.66} y={y + 0.5} width={w * 0.34 - 0.5} height={80 - y} rx="2" />
    </>
  )
}

const ART: Record<Exclude<DrawTool, 'shape'>, (color: string) => ReactNode> = {
  pen: (c) => (
    <>
      <path className="pen-body" d="M10 29 L15.5 12 H20.5 L26 29 Z" />
      <path className="pen-tip" fill={c} d="M15.5 12 L17.2 5.4 Q18 3.6 18.8 5.4 L20.5 12 Z" />
      <Barrel y={28} />
      <rect fill={c} x="9" y="36" width="18" height="4" />
    </>
  ),
  pencil: (c) => (
    <>
      <path className="pen-wood" d="M9 28 L15.4 11 H20.6 L27 28 Z" />
      <path className="pen-tip" fill={c} d="M15.4 11 L17.4 5.2 Q18 4 18.6 5.2 L20.6 11 Z" />
      <path className="pen-tip" fill={c} d="M9 28 Q12 24.5 15 28 Q18 24.5 21 28 Q24 24.5 27 28 V80 H9 Z" />
      <path className="pen-light" d="M9 28 Q12 24.5 15 28 V80 H9 Z" />
      <path className="pen-side" d="M21 28 Q24 24.5 27 28 V80 H21 Z" />
    </>
  ),
  marker: (c) => (
    <>
      <path className="pen-tip" fill={c} d="M14 17 V9 Q14 5 18 5 Q22 5 22 9 V17 Z" />
      <path className="pen-body" d="M9 28 Q9 17 14 16 H22 Q27 17 27 28 Z" />
      <Barrel y={27} x={8} w={20} />
      <rect fill={c} x="8" y="35" width="20" height="7" />
    </>
  ),
  highlighter: (c) => (
    <>
      <path className="pen-tip" fill={c} d="M12.5 18 V10.5 L23.5 5 V18 Z" />
      <path className="pen-body" d="M7 30 L11 17 H25 L29 30 Z" />
      <Barrel y={29} x={7} w={22} />
      <rect fill={c} x="7" y="35" width="22" height="13" />
    </>
  ),
  eraser: () => (
    <>
      <path className="pen-rubber" d="M8 28 V13 Q8 6 15 6 H21 Q28 6 28 13 V28 Z" />
      <Barrel y={26} x={7} w={22} />
      <path className="pen-line" d="M7 32 H29 M7 36 H29" />
    </>
  ),
  lasso: () => (
    <>
      <path className="pen-lasso" d="M18 22 C9 22 7 17 7 13.5 C7 9 12 6 18 6 C24 6 29 9 29 13.5 C29 17 26 22 18 22 Z" />
      <Barrel y={26} />
      <path className="pen-line" d="M9 33 H27" />
    </>
  ),
}
