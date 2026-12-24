/** SHA-1 without crypto.subtle, which plain http addresses don't have. Only to unscramble a book's fonts. */
export function sha1(text: string): Uint8Array {
  const data = new TextEncoder().encode(text)
  const size = (((data.length + 8) >> 6) + 1) * 64
  const bytes = new Uint8Array(size)
  bytes.set(data)
  bytes[data.length] = 0x80
  const view = new DataView(bytes.buffer)
  view.setUint32(size - 4, data.length * 8)
  const h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  const w = new Array<number>(80)
  const rol = (x: number, n: number) => (x << n) | (x >>> (32 - n))
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 80; i++) w[i] = i < 16 ? view.getInt32(at + i * 4) : rol(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1)
    let [a, b, c, d, e] = h
    for (let i = 0; i < 80; i++) {
      const f = i < 20 ? (b & c) | (~b & d) : i < 40 ? b ^ c ^ d : i < 60 ? (b & c) | (b & d) | (c & d) : b ^ c ^ d
      const t = (rol(a, 5) + f + e + w[i] + [0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xca62c1d6][Math.floor(i / 20)]) | 0
      e = d
      d = c
      c = rol(b, 30)
      b = a
      a = t
    }
    ;[a, b, c, d, e].forEach((x, i) => (h[i] = (h[i] + x) | 0))
  }
  const out = new DataView(new ArrayBuffer(20))
  h.forEach((x, i) => out.setInt32(i * 4, x))
  return new Uint8Array(out.buffer)
}
