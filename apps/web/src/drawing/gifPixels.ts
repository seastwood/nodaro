/**
 * A picture's pixels for a GIF, which has at most 256 colours in each frame: with no more than that in
 * it they're kept exactly, else the nearest ones are found. A pixel is there or it isn't: the faintest get
 * a place of their own among the colours (`clearIndex`; -1: there are none), others (highlighter, a layer
 * that's half see-through) look as they do on white.
 */
const FAINT = 64
export async function gifPixels(pixels: Uint8ClampedArray): Promise<{ index: Uint8Array; palette: number[][]; clearIndex: number }> {
  const data = new Uint8ClampedArray(pixels)
  const n = data.length / 4
  let clear = false
  for (let p = 0; p < data.length; p += 4) {
    const a = data[p + 3]
    if (a === 255) continue
    if (a < FAINT) {
      clear = true
      data[p + 3] = 0
      continue
    }
    for (let i = p; i < p + 3; i++) data[i] = 255 - ((255 - data[i]) * a) / 255
    data[p + 3] = 255
  }
  const room = clear ? 255 : 256

  const index = new Uint8Array(n)
  const places = new Map<number, number>()
  let palette: number[][] = []
  let exact = true
  for (let i = 0; i < n; i++) {
    const p = i * 4
    if (data[p + 3] === 0) continue
    const rgb = (data[p] << 16) | (data[p + 1] << 8) | data[p + 2]
    let at = places.get(rgb)
    if (at === undefined) {
      if (palette.length === room) {
        exact = false
        break
      }
      places.set(rgb, (at = palette.length))
      palette.push([data[p], data[p + 1], data[p + 2]])
    }
    index[i] = at
  }
  let out: Uint8Array = index
  if (!exact) {
    const { applyPalette, quantize } = await import('gifenc')
    palette = quantize(data, room, { format: 'rgb565' }).slice(0, room)
    out = applyPalette(data, palette, 'rgb565')
  }
  if (!clear) return { index: out, palette, clearIndex: -1 }
  const clearIndex = palette.length
  palette.push([0, 0, 0])
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] === 0) out[i] = clearIndex
  return { index: out, palette, clearIndex }
}
