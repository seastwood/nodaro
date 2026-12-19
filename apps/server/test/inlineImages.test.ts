import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isComplete } from '../src/inlineImages'

describe('isComplete', () => {
  const png = fs.readFileSync(path.join(__dirname, '../../web/public/favicon-64.png'))

  it('knows a whole PNG from one cut off partway', () => {
    expect(isComplete('image/png', png)).toBe(true)
    expect(isComplete('image/png', png.subarray(0, png.length - 1))).toBe(false)
    expect(isComplete('image/png', png.subarray(0, png.length >> 1))).toBe(false)
  })

  it('finds a JPEG’s end marker, also with padding after it', () => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 7), Buffer.from([0xff, 0xd9])])
    expect(isComplete('image/jpeg', jpeg)).toBe(true)
    expect(isComplete('image/jpeg', Buffer.concat([jpeg, Buffer.alloc(16)]))).toBe(true)
    expect(isComplete('image/jpeg', jpeg.subarray(0, 300))).toBe(false)
  })

  it('checks a GIF’s trailer and a WebP’s length', () => {
    expect(isComplete('image/gif', Buffer.from('GIF89a…;'))).toBe(true)
    expect(isComplete('image/gif', Buffer.from('GIF89a…'))).toBe(false)
    const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(20)])
    webp.writeUInt32LE(webp.length - 8, 4)
    expect(isComplete('image/webp', webp)).toBe(true)
    expect(isComplete('image/webp', webp.subarray(0, 20))).toBe(false)
  })
})
