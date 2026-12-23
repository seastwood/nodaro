import { describe, expect, it } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ClaudeSignIn, linkIn, NO_DOWNLOADER, plain, readStatus, tokenIn } from '../src/claudeSignIn'
import { CLAUDE_TOKEN_ENV } from '../src/userSsh'

/** A "computer": a home folder here, with a stand-in claude, run with bash (pty: plain pipes). */
function computer(claude: string) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-claude-'))
  const home = path.join(root, 'home')
  fs.mkdirSync(`${root}/bin`, { recursive: true })
  fs.mkdirSync(home)
  if (claude) fs.writeFileSync(`${root}/bin/claude`, claude, { mode: 0o755 })
  const env = { HOME: home, PATH: `${root}/bin:/usr/bin:/bin` }
  return {
    home,
    ssh: {
      exec: async (command: string, opts: { input?: string } = {}) => {
        const r = spawnSync('bash', ['-c', CLAUDE_TOKEN_ENV + command], { input: opts.input ?? '', env, encoding: 'utf8' })
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
      },
      pty: async (command: string) => {
        const c = spawn('bash', ['-c', CLAUDE_TOKEN_ENV + command], { env })
        return {
          onData: (fn: (s: string) => void) => (c.stdout.on('data', (d) => fn(String(d))), c.stderr.on('data', (d) => fn(String(d)))),
          onClose: (fn: () => void) => void c.on('close', fn),
          write: (s: string) => void c.stdin.write(s.replace(/\r/g, '\n')),
          close: () => void c.kill(),
        }
      },
    },
  }
}

// like the real one: status from the saved token; setup-token shows a link (inside an OSC 8 hyperlink), takes a code, prints a token
const FAKE = `#!/bin/bash
if [ "$1" = auth ]; then
  if [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ]; then echo '{"loggedIn": true, "authMethod": "oauth_token"}'; else echo '{"loggedIn": false, "authMethod": "none"}'; exit 1; fi
  exit 0
fi
if [ "$1" = setup-token ]; then
  [ -n "$CLAUDE_CODE_OAUTH_TOKEN" ] && { echo "old token leaked in"; exit 3; }
  printf '\\e[1mWelcome\\e[0m\\r\\n\\e]8;id=x;https://claude.ai/oauth/authorize?abc_123\\aopen\\e]8;;\\a https://claude.ai/oauth/authorize?abc_123\\r\\nPaste code here if prompted\\r\\n> '
  read code
  if [ "$code" = "good#state" ]; then printf '\\r\\n\\e[32m✓\\e[0m Your OAuth token:\\r\\n\\r\\nsk-ant-oat01-AbC_dEf-1234567890abcdefghij\\r\\n'; else echo "OAuth error: Invalid code"; exit 1; fi
  exit 0
fi
`

describe('signing Claude in on a computer (claudeSignIn.ts)', () => {
  it('reads terminal output', () => {
    expect(plain('\x1b[1mhi\x1b[0m\r\n')).toBe(' hi \n')
    expect(linkIn('x \x1b]8;id=1;https://claude.ai/oauth/authorize?q=1\x07https://claude.ai/oauth/authorize?q=1\x1b]8;;\x07\r\n')).toBe('https://claude.ai/oauth/authorize?q=1')
    expect(tokenIn('Token:\r\n\x1b[1msk-ant-oat01-abcDEF_ghi-jklmnopqrstuvwx\x1b[0m')).toBe('sk-ant-oat01-abcDEF_ghi-jklmnopqrstuvwx')
    expect(readStatus({ code: 0, stdout: 'NO-CLAUDE\n', stderr: '' })).toMatchObject({ installed: false, loggedIn: false })
    expect(readStatus({ code: 1, stdout: '{"loggedIn": false, "authMethod": "none"}', stderr: '' })).toMatchObject({ installed: true, loggedIn: false, method: null })
    expect(readStatus({ code: 0, stdout: 'error: unknown command auth', stderr: '' })).toMatchObject({ installed: true, loggedIn: false })
  })

  it('says when claude is missing', async () => {
    const c = computer('')
    const s = new ClaudeSignIn(() => c.ssh)
    expect(await s.check('server')).toMatchObject({ installed: false })
    expect(await s.start('server')).toMatchObject({ state: 'failed' })
  })

  it('Install says why when there is no curl or wget, or when claude is still missing after it', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-install-'))
    fs.mkdirSync(`${root}/bin`)
    fs.symlinkSync('/bin/bash', `${root}/bin/bash`)
    const ssh = {
      exec: async (command: string) => {
        const r = spawnSync('/bin/bash', ['-c', command], { env: { HOME: root, PATH: `${root}/bin` }, encoding: 'utf8' })
        return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }
      },
      pty: async () => {
        throw new Error('no pty')
      },
    }
    const s = new ClaudeSignIn(() => ssh)
    await expect(s.install('m1')).rejects.toThrow(NO_DOWNLOADER)
    // a curl that hands bash an empty script: bash exits 0, yet nothing was installed
    fs.writeFileSync(`${root}/bin/curl`, '#!/bin/bash\nexit 0\n', { mode: 0o755 })
    await expect(s.install('m1')).rejects.toThrow(/still isn’t found/)
    // a failed download fails the whole pipe
    fs.writeFileSync(`${root}/bin/curl`, '#!/bin/bash\necho "curl: (6) Could not resolve host" >&2; exit 6\n', { mode: 0o755 })
    await expect(s.install('m1')).rejects.toThrow(/installer failed/)
  })

  it('shows the link, takes the code, saves the token there (only that user can read it), and is signed in', async () => {
    const c = computer(FAKE)
    const changed: string[] = []
    const s = new ClaudeSignIn(() => c.ssh, (w) => changed.push(w))
    expect(await s.check('mac1')).toMatchObject({ installed: true, loggedIn: false })
    expect(await s.start('mac1')).toEqual({ state: 'waiting', url: 'https://claude.ai/oauth/authorize?abc_123' })
    expect(await s.code('mac1', ' good#state \n')).toEqual({ state: 'done', method: 'oauth_token' })
    const file = path.join(c.home, '.config/nodaro/claude-token')
    expect(fs.readFileSync(file, 'utf8')).toBe('sk-ant-oat01-AbC_dEf-1234567890abcdefghij\n')
    expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    expect(s.status('mac1')).toMatchObject({ loggedIn: true })
    expect(changed).toContain('mac1')
    // and a new sign-in isn't spoiled by the token already there
    expect(await s.start('mac1')).toMatchObject({ state: 'waiting' })
    s.close()
  })

  it('a wrong code fails with what claude said', async () => {
    const c = computer(FAKE)
    const s = new ClaudeSignIn(() => c.ssh)
    await s.start('server')
    const r = await s.code('server', 'nope')
    expect(r.state).toBe('failed')
    expect((r as { error: string }).error).toMatch(/Invalid code/)
    await expect(s.code('server', 'good#state')).rejects.toThrow(/start again/)
  })

  it('a run that found it signed out says so at once', async () => {
    const c = computer(FAKE)
    const changed: string[] = []
    const s = new ClaudeSignIn(() => c.ssh, (w) => changed.push(w))
    s.signedOut('mac1')
    expect(s.status('mac1')).toMatchObject({ loggedIn: false })
    expect(changed).toEqual(['mac1'])
  })

  it('a refused run counts over a saved sign-in, until you sign in again', async () => {
    const c = computer(FAKE)
    fs.mkdirSync(path.join(c.home, '.config/nodaro'), { recursive: true })
    fs.writeFileSync(path.join(c.home, '.config/nodaro/claude-token'), 'sk-ant-oat01-expired\n')
    const s = new ClaudeSignIn(() => c.ssh)
    expect(await s.check('mac1')).toMatchObject({ loggedIn: true })
    s.signedOut('mac1')
    expect(await s.check('mac1')).toMatchObject({ loggedIn: false })
    await s.start('mac1')
    expect(await s.code('mac1', 'good#state')).toMatchObject({ state: 'done' })
    expect(s.status('mac1')).toMatchObject({ loggedIn: true })
    s.close()
  })

  it('a check that fails or can’t be read isn’t “signed out”: what was known stays', async () => {
    let answer: () => { code: number; stdout: string; stderr: string } = () => ({ code: 0, stdout: '{"loggedIn": true, "authMethod": "claude.ai"}', stderr: '' })
    const changed: string[] = []
    const s = new ClaudeSignIn(() => ({ exec: async () => answer(), pty: async () => Promise.reject(new Error('no pty')) }), (w) => changed.push(w))
    await s.check('server')
    answer = () => ({ code: 1, stdout: '', stderr: 'Segmentation fault' })
    expect(await s.check('server')).toMatchObject({ installed: true, loggedIn: true, error: expect.stringContaining('Segmentation fault') })
    answer = () => {
      throw new Error('Timed out')
    }
    expect(await s.check('server')).toMatchObject({ installed: true, loggedIn: true, error: 'Timed out' })
    expect(changed).toEqual(['server'])
    // nothing known before: the error says so, and signing in doesn't claim Claude isn't installed
    expect(await s.check('mac1')).toMatchObject({ error: 'Timed out' })
    expect(await s.start('mac1')).toMatchObject({ state: 'failed', error: expect.stringContaining('Timed out') })
  })

  it('installs in the background, once at a time, and keeps why it failed', async () => {
    let finish!: () => void
    let ran = 0
    const s = new ClaudeSignIn(() => ({
      exec: () => (ran++, new Promise((r) => (finish = () => r({ code: 1, stdout: 'no space left', stderr: '' })))),
      pty: async () => Promise.reject(new Error('no pty')),
    }))
    const going = s.beginInstall('pc')
    expect(s.installing('pc')).toEqual({ state: 'installing' })
    await s.beginInstall('pc')
    expect(ran).toBe(1)
    finish()
    await going
    expect(s.installing('pc')).toMatchObject({ state: 'failed', error: expect.stringContaining('no space left') })
  })

  it('a sign-in that can’t start says why in login()', async () => {
    const s = new ClaudeSignIn(() => {
      throw new Error('No such computer')
    })
    await s.beginLogin('pc')
    expect(s.login('pc')).toEqual({ state: 'failed', error: 'No such computer' })
  })
})
