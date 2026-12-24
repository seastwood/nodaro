import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config'

const here = path.dirname(fileURLToPath(import.meta.url))
const text = fs.readFileSync(path.join(here, '../.env.example'), 'utf8')
const src = path.join(here, '../src')

/** one setting: name, description (may go on, indented), default, and its line */
const BLOCK = /^# Name: (\w+)\n# Description: .+\n(?:#   .+\n)*# Default: .+\n(# )?(\w+)=(.*)$/gm
const settings = [...text.matchAll(BLOCK)].map((m) => ({ name: m[1], optional: Boolean(m[2]), line: m[3], value: m[4] }))

/** read by the server, but not settings for this file */
const NOT_SETTINGS = new Set([
  'NODARO_BACKUP_PASSPHRASE', // for one command: decrypt
  'NODARO_TERMINAL_PASSWORD', // for one command: terminal-setup
  'NODARO_SETUP_YES', // the same
  'NODARO_KEY', // for the small MCP client the server hands out
  'NODARO_URL', // the same
  'NODARO_GUIDES_DIR', // for development
])

/** read by docker-compose.yml, not the server */
const COMPOSE = [...fs.readFileSync(path.join(here, '../../../docker-compose.yml'), 'utf8').matchAll(/\$\{(\w+)/g)].map((m) => m[1])

describe('.env.example', () => {
  it('has every setting the server reads', () => {
    const read = new Set<string>(COMPOSE)
    for (const f of fs.readdirSync(src, { recursive: true }) as string[])
      if (f.endsWith('.ts')) for (const m of fs.readFileSync(path.join(src, f), 'utf8').matchAll(/\benv\.((?:NODARO|ANTHROPIC)_[A-Z0-9_]+)/g)) read.add(m[1])
    const names = settings.map((s) => s.name)
    expect(read.size).toBeGreaterThan(30)
    expect([...read].filter((n) => !NOT_SETTINGS.has(n) && !names.includes(n))).toEqual([])
    // and none twice, or that nothing reads
    expect(names.filter((n, i) => !read.has(n) || names.indexOf(n) !== i)).toEqual([])
  })

  it('is all in the same format, with only the token switched on', () => {
    expect(settings.every((s) => s.name === s.line)).toBe(true)
    expect(settings).toHaveLength(text.match(/^(# )?[A-Z0-9_]+=/gm)!.length)
    expect(settings.filter((s) => !s.optional).map((s) => s.name)).toEqual(['NODARO_TOKEN'])
    // the README's command fills it in
    expect(text).toMatch(/^NODARO_TOKEN=$/m)
  })

  it('shows the real defaults: switching every line on changes nothing', () => {
    expect(loadConfig(Object.fromEntries(settings.map((s) => [s.name, s.value])))).toEqual(loadConfig({}))
  })
})
