import { useMemo } from 'react'
import { SHADE, strokeSvg, type Stroke } from '@nodaro/core'
import { ShadeSlider } from '../drawing/InkToolbar'
import { useSettings } from '../lib/settings'

/** a pencil going from upright to lying flat */
const N = 90
const SAMPLE: Stroke = {
  id: 'shade',
  tool: 'pencil',
  color: '#000000',
  size: 5,
  pr: 1,
  pts: Array.from({ length: N }, (_, i) => [14 + i * 3, 22 + Math.sin(i / 9) * 3, 0.35]).flat(),
  tilt: Array.from({ length: N }, (_, i) => 40 + (i * 42) / N),
}

/** How dark the pencil shades, with a line that shows it: upright at its left end, on its side at its right. */
export function ShadeSetting() {
  const shade = useSettings((s) => s.shadeLevel ?? SHADE)
  const svg = useMemo(() => strokeSvg({ ...SAMPLE, shade }, 'currentColor'), [shade])
  return (
    <div className="shade-setting">
      <ShadeSlider />
      <svg viewBox="0 0 300 44" role="img" aria-label="How the shading looks" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="hint">Further right shades more. This slider is also with the pencil’s sizes as you draw.</p>
    </div>
  )
}
