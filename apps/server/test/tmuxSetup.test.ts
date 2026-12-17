import { describe, expect, it } from 'vitest'
import { readTmux, TmuxSetup } from '../src/tmuxSetup'

const r = (stdout: string, code = 0) => ({ stdout, stderr: '', code })

describe('readTmux', () => {
  it('there already', () => {
    expect(readTmux(r('HAVE-TMUX\nDarwin\nhas-brew\n'))).toMatchObject({ installed: true, os: 'mac', command: null })
  })
  it('a Mac with Homebrew: the server installs it', () => {
    expect(readTmux(r('Darwin\nhas-brew\n'))).toMatchObject({ installed: false, os: 'mac', canInstall: true, command: 'brew install tmux' })
  })
  it('a Mac without Homebrew: Homebrew’s installer, then tmux, in a terminal', () => {
    const t = readTmux(r('Darwin\n'))
    expect(t).toMatchObject({ installed: false, canInstall: false })
    expect(t.command).toContain('Homebrew/install')
    expect(t.command).toContain('brew install tmux')
  })
  it('Linux: sudo, by itself only when it asks no password', () => {
    expect(readTmux(r('Linux\nhas-apt-get\n'))).toMatchObject({ os: 'linux', canInstall: false, command: 'sudo apt-get install -y tmux' })
    expect(readTmux(r('Linux\nhas-apt-get\nNOPASS\n'))).toMatchObject({ canInstall: true })
    expect(readTmux(r('Linux\n')).error).toBeTruthy()
  })
})

describe('TmuxSetup.install', () => {
  it('runs brew without updating Homebrew, then looks again', async () => {
    const ran: string[] = []
    let have = false
    const t = new TmuxSetup(() => ({
      exec: async (c: string) => {
        ran.push(c)
        if (c.includes('brew install tmux')) have = true
        return r(c.startsWith('command -v tmux') ? `${have ? 'HAVE-TMUX\n' : ''}Darwin\nhas-brew\n` : 'ok')
      },
    }))
    expect((await t.install('m1')).installed).toBe(true)
    expect(ran.some((c) => c.includes('HOMEBREW_NO_AUTO_UPDATE=1') && c.includes('brew install tmux'))).toBe(true)
  })
  it('needs a password: says the command, runs nothing', async () => {
    const ran: string[] = []
    const t = new TmuxSetup(() => ({ exec: async (c: string) => (ran.push(c), r('Linux\nhas-apt-get\n')) }))
    await expect(t.install('server')).rejects.toThrow(/sudo apt-get install -y tmux/)
    expect(ran).toHaveLength(1)
  })
})
