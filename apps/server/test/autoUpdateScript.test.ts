import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * scripts/auto-update.sh in a sandbox: a real git origin and checkout, with
 * stand-ins for the root-only commands (id, systemctl, curl, npm…) on PATH.
 * The stand-in npm "builds" by writing the commit into apps/server/dist; the
 * stand-in curl answers the health check unless the built commit says BROKEN.
 */

const SCRIPT = path.resolve(__dirname, '../../../scripts/auto-update.sh')
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } }).trim()

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-aus-'))
  roots.push(root)
  const origin = path.join(root, 'origin.git')
  const seed = path.join(root, 'seed')
  const code = path.join(root, 'code')
  const data = path.join(root, 'data')
  const bin = path.join(root, 'bin')
  fs.mkdirSync(bin)
  fs.mkdirSync(data)
  git(root, 'init', '-q', '--bare', '-b', 'main', origin)
  git(root, 'clone', '-q', origin, seed)
  fs.mkdirSync(path.join(seed, 'scripts'))
  fs.copyFileSync(SCRIPT, path.join(seed, 'scripts/auto-update.sh'))
  fs.writeFileSync(path.join(seed, '.gitignore'), 'dist/\nnode_modules/\n')
  fs.writeFileSync(path.join(seed, 'package-lock.json'), '{}\n')
  fs.writeFileSync(path.join(seed, 'app.txt'), 'v1\n')
  git(seed, 'add', '-A')
  git(seed, 'commit', '-qm', 'v1')
  git(seed, 'push', '-q', 'origin', 'main')
  git(root, 'clone', '-q', origin, code)
  const stub = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 })
  stub('id', '[ "$1" = -u ] && echo 0 && exit; [ "$*" = "-g nodaro" ] && echo 999 && exit; /usr/bin/id "$@"')
  // dropping to the server's user: noted, and refused if the test says so
  stub('setpriv', `echo "$1 $2 $3" >> "${root}/setpriv"; [ -f "${root}/no-setpriv" ] && exit 1; while [ "$1" != -- ]; do shift; done; shift; exec "$@"`)
  stub('sleep', 'exit 0')
  stub('sync', 'exit 0')
  stub('chown', 'exit 0')
  stub('chgrp', 'exit 0')
  stub('journalctl', 'echo "Cannot find module boom"')
  // plenty of room, unless the test says otherwise (in MB)
  stub('df', `echo Filesystem; echo "disk 0 0 $(( $(cat "${root}/free" 2>/dev/null || echo 9000) * 1024 )) 0% /"`)
  stub('systemctl', `case "$1" in cat) [ "$2" = nodaro ];; show) [ "$3" = User ] && echo nodaro && exit; [ "$2" = "-p" ] && [ "$3" = Environment ] && echo "NODARO_DATA_DIR=${data}" || echo 4242;; is-active) cat "${root}/state" 2>/dev/null || echo active;; restart) echo restart >> "${root}/restarts";; esac`)
  stub('npm', `if [ "$1" = run ]; then [ -f "${root}/cut" ] && grep -q v2 app.txt && kill -9 0; mkdir -p apps/server/dist && cat app.txt > apps/server/dist/built; grep -q FAILBUILD app.txt && exit 1; exit 0; fi; mkdir -p node_modules; exit 0`)
  stub('curl', `[ -f "${root}/hang" ] && ! [ -f "${root}/restarts" ] && exit 28; grep -q BROKEN "${code}/apps/server/dist/built" 2>/dev/null && exit 7; [ -f "${code}/node_modules/missing" ] && exit 7; exit 0`)
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` }
  const push = (text: string, added?: string) => {
    git(seed, 'pull', '-q', '--ff-only')
    fs.writeFileSync(path.join(seed, 'app.txt'), text)
    if (added) {
      fs.writeFileSync(path.join(seed, added), text)
      git(seed, 'add', added)
    }
    git(seed, 'commit', '-qam', text.trim())
    git(seed, 'push', '-q', 'origin', 'main')
    return git(seed, 'rev-parse', 'HEAD')
  }
  const run = (...args: string[]) => spawnSync('bash', [path.join(code, 'scripts/auto-update.sh'), ...args], { cwd: root, env, encoding: 'utf8', ...({ detached: true } as object) })
  const upd = path.join(data, 'updates')
  const read = (f: string) => JSON.parse(fs.readFileSync(path.join(upd, f), 'utf8'))
  const built = () => fs.readFileSync(path.join(code, 'apps/server/dist/built'), 'utf8').trim()
  // the running build: v1
  execFileSync('npm', ['run', 'build'], { cwd: code, env })
  const file = (name: string, text = '') => (fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true }), fs.writeFileSync(path.join(root, name), text))
  const history = () => fs.readFileSync(path.join(code, '.git/nodaro-history.log'), 'utf8')
  return { history, root, file, code, upd, push, run, read, built, head: () => git(code, 'rev-parse', 'HEAD'), request: (v: unknown) => (fs.mkdirSync(upd, { recursive: true }), fs.writeFileSync(path.join(upd, 'request.json'), JSON.stringify(v))) }
}

describe('scripts/auto-update.sh', () => {
  it('without a request: only says it’s alive', () => {
    const s = sandbox()
    expect(s.run().status).toBe(0)
    expect(s.read('agent.json')).toMatchObject({ version: 1, previous: '', commit: s.head() })
    expect(fs.existsSync(path.join(s.upd, 'result.json'))).toBe(false)
  })

  it('reads and writes the server’s folder only as the server’s user', () => {
    const s = sandbox()
    const v2 = s.push('v2\n')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(0)
    expect(fs.readFileSync(path.join(s.root, 'setpriv'), 'utf8')).toContain('--reuid=nodaro --regid=999 --init-groups')

    // with no way to become that user, root does nothing there itself
    fs.rmSync(s.upd, { recursive: true })
    s.request({ action: 'rollback' })
    s.file('no-setpriv')
    s.run()
    expect(fs.readdirSync(s.upd)).toEqual(['request.json'])
    expect(s.built()).toBe('v2')
    // nor does saying what it does depend on last.log
    const r = s.run('--rollback')
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('Back on')
    expect(fs.readdirSync(s.upd)).toEqual(['request.json'])
  })

  it('doesn’t write through links put where its files go', () => {
    const s = sandbox()
    const other = path.join(s.root, 'other')
    fs.writeFileSync(other, 'untouched\n', { mode: 0o600 })
    s.request({ action: 'install', sha: s.push('v2\n') })
    const names = ['.agent.json.tmp', 'agent.json', '.result.json.tmp', 'result.json', 'last.log']
    names.forEach((n) => fs.symlinkSync(other, path.join(s.upd, n)))
    expect(s.run().status).toBe(0)
    expect(fs.readFileSync(other, 'utf8')).toBe('untouched\n')
    expect(fs.statSync(other).mode & 0o777).toBe(0o600)
    for (const n of ['agent.json', 'result.json', 'last.log']) expect(fs.lstatSync(path.join(s.upd, n)).isFile()).toBe(true)
    expect(s.read('result.json')).toMatchObject({ state: 'done' })
  })

  it('waits to restart while the server says a run is saving its work, and not for an old file', () => {
    for (const [age, waits] of [[0, true], [60, false]] as const) {
      const s = sandbox()
      s.request({ action: 'install', sha: s.push('v2\n') })
      const at = Date.now() / 1000 - age
      fs.writeFileSync(path.join(s.upd, 'busy'), '')
      fs.utimesSync(path.join(s.upd, 'busy'), at, at)
      const r = s.run()
      expect(r.status, r.stdout + r.stderr).toBe(0)
      expect(r.stdout.includes('Waiting for an Automation run')).toBe(waits)
      expect(s.built()).toBe('v2')
    }
  })

  it('installs the asked commit of main, keeps the one before, and can roll back to it', () => {
    const s = sandbox()
    const v1 = s.head()
    const v2 = s.push('v2\n')
    s.request({ action: 'install', sha: v2 })
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(s.head()).toBe(v2)
    expect(s.built()).toBe('v2')
    expect(s.read('result.json')).toMatchObject({ state: 'done', action: 'install', from: v1, to: v2 })
    expect(s.read('agent.json').previous).toBe(v1)
    expect(fs.existsSync(path.join(s.upd, 'request.json'))).toBe(false)

    s.request({ action: 'rollback' })
    expect(s.run().status).toBe(0)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.read('result.json')).toMatchObject({ state: 'done', action: 'rollback', to: v1 })
    expect(s.read('agent.json').previous).toBe('')
  })

  it('goes back by itself when the new build doesn’t answer, or doesn’t build', () => {
    const s = sandbox()
    const v1 = s.head()
    const bad = s.push('BROKEN\n')
    s.request({ action: 'install', sha: bad })
    expect(s.run().status).toBe(1)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.read('result.json')).toMatchObject({ state: 'rolled-back', to: bad })
    expect(s.read('result.json').message).toContain('health check')

    const fails = s.push('FAILBUILD\n')
    s.request({ action: 'install', sha: fails })
    expect(s.run().status).toBe(1)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.read('result.json').message).toContain('build failed')
  })

  it('refuses commits that aren’t on main, and local changes', () => {
    const s = sandbox()
    const v1 = s.head()
    s.request({ action: 'install', sha: 'deadbeef' })
    expect(s.run().status).toBe(1)
    expect(s.read('result.json')).toMatchObject({ state: 'failed' })
    expect(s.head()).toBe(v1)

    const v2 = s.push('v2\n')
    fs.writeFileSync(path.join(s.code, 'app.txt'), 'edited here\n')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(1)
    expect(s.read('result.json').message).toContain('local changes')
    expect(s.head()).toBe(v1)
  })

  it('ignores anything but the two fields it knows', () => {
    const s = sandbox()
    s.request({ action: 'install; rm -rf /', sha: '$(touch /tmp/x)' })
    expect(s.run().status).toBe(0)
    expect(fs.existsSync(path.join(s.upd, 'request.json'))).toBe(false)
    expect(fs.existsSync(path.join(s.upd, 'result.json'))).toBe(false)
  })

  it('changes nothing when it’s cut off while building', () => {
    const s = sandbox()
    const v1 = s.head()
    s.request({ action: 'install', sha: s.push('v2\n') })
    s.file('cut')
    expect(s.run().signal).toBe('SIGKILL')
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.run().status).toBe(0)
    expect(s.read('result.json')).toMatchObject({ state: 'rolled-back' })
    expect(s.read('result.json').message).toContain('Nothing was changed')
    expect(fs.existsSync(path.join(s.code, '.next-build'))).toBe(false)
  })

  it('puts the build before back when it was cut off while switching', () => {
    const s = sandbox()
    const v1 = s.head()
    const v2 = s.push('v2\n')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(0)
    // as a power cut would leave it: still marked, and half of what's installed gone
    s.file('code/.git/nodaro-pending', `${v1}\n${v2}\n`)
    s.file('code/node_modules/missing')
    fs.rmSync(path.join(s.code, 'apps/server/dist'), { recursive: true })
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.read('result.json')).toMatchObject({ state: 'rolled-back', to: v2 })
    expect(fs.existsSync(path.join(s.code, '.git/nodaro-pending'))).toBe(false)
  })

  it('repairs a server that keeps failing to start, but leaves a stopped one alone', () => {
    const s = sandbox()
    const v1 = s.head()
    s.request({ action: 'install', sha: s.push('v2\n') })
    expect(s.run().status).toBe(0)
    s.file('code/node_modules/missing')
    s.file('state', 'inactive')
    s.run()
    expect(s.built()).toBe('v2')
    s.file('state', 'activating')
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(fs.existsSync(path.join(s.code, 'node_modules/missing'))).toBe(false)
  })

  it('builds nothing on an almost full disk, and says so without blaming the version', () => {
    const s = sandbox()
    const v1 = s.head()
    const v2 = s.push('v2\n')
    s.file('free', '200')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(1)
    expect(s.head()).toBe(v1)
    expect(s.built()).toBe('v1')
    expect(s.read('result.json')).toMatchObject({ state: 'failed', to: '' })
    expect(s.read('result.json').message).toContain('disk is almost full')
    expect(s.history()).toContain('disk is almost full')

    s.file('free', '9000')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(0)
    expect(s.built()).toBe('v2')
  })

  it('puts the libraries back even when git can’t move, and finishes that later', () => {
    const s = sandbox()
    const v1 = s.head()
    const v2 = s.push('v2\n')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(0)
    s.file('code/.git/nodaro-pending', `${v1}\n${v2}\n`)
    s.file('code/node_modules/missing')
    // as a full disk does to git: it can't write
    const git = path.join(s.root, 'bin/git')
    fs.writeFileSync(git, '#!/usr/bin/env bash\n[ "$1" = reset ] && exit 128\nexec /usr/bin/git "$@"\n', { mode: 0o755 })
    expect(s.run().status).toBe(0)
    expect(s.built()).toBe('v1')
    expect(fs.existsSync(path.join(s.code, 'node_modules/missing'))).toBe(false)
    expect(fs.existsSync(path.join(s.code, '.git/nodaro-pending'))).toBe(true)
    fs.rmSync(git)
    expect(s.run().status).toBe(0)
    expect(s.head()).toBe(v1)
    expect(fs.existsSync(path.join(s.code, '.git/nodaro-pending'))).toBe(false)
  })

  it('isn’t stopped by files a cut-off git command left at another commit', () => {
    const s = sandbox()
    const v2 = s.push('v2\n')
    s.request({ action: 'install', sha: v2 })
    expect(s.run().status).toBe(0)
    // HEAD at v2, the files still v1's
    fs.writeFileSync(path.join(s.code, 'app.txt'), 'v1\n')
    const v3 = s.push('v3\n')
    s.request({ action: 'install', sha: v3 })
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(s.head()).toBe(v3)
    expect(s.built()).toBe('v3')
  })

  it('installs over the new files a cut-off update left behind, and keeps the rollback copy apart', () => {
    const s = sandbox()
    const v1 = s.head()
    const v2 = s.push('v2\n', 'new.txt')
    s.file('code/new.txt', 'v2\n')
    s.request({ action: 'install', sha: v2 })
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(s.head()).toBe(v2)
    // rolled back by a cut-off, then built by hand: what's kept doesn't change with it
    s.file('code/.git/nodaro-pending', `${v1}\n${v2}\n`)
    expect(s.run().status).toBe(0)
    s.file('code/apps/server/dist/built', 'by hand\n')
    expect(fs.readFileSync(path.join(s.code, '.previous-build/apps/server/dist/built'), 'utf8')).toBe('v1\n')
  })

  it('restarts a server that stopped answering, and keeps its log', () => {
    const s = sandbox()
    s.run() // it answers
    s.file('hang')
    expect(s.run().status).toBe(0)
    expect(fs.readFileSync(path.join(s.root, 'restarts'), 'utf8')).toBe('restart\n')
    const history = s.history()
    expect(history).toContain('Cannot find module boom')
    expect(history).toContain('Restarted the server')
  })
})
