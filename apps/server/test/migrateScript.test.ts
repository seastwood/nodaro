import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * scripts/migrate-to-nodaro.sh against a pretend root (NODARO_MIGRATE_ROOT):
 * a server set up under the Reconnotes names, with stand-ins for the root-only
 * commands (id, usermod, systemctl, curl…) on PATH.
 */

const SCRIPT = path.resolve(__dirname, '../../../scripts/migrate-to-nodaro.sh')
const roots: string[] = []
afterEach(() => roots.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })))

function oldServer() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-mig-'))
  roots.push(root)
  const at = (p: string) => path.join(root, p)
  const write = (p: string, text: string) => (fs.mkdirSync(path.dirname(at(p)), { recursive: true }), fs.writeFileSync(at(p), text))
  const bin = at('stubs')
  fs.mkdirSync(bin)
  for (const d of ['usr/local/bin', 'var/spool/cron/crontabs']) fs.mkdirSync(at(d), { recursive: true })

  const code = at('opt/reconnotes')
  fs.mkdirSync(code, { recursive: true })
  execFileSync('git', ['init', '-q', code])
  execFileSync('git', ['-C', code, 'remote', 'add', 'origin', 'https://github.com/seastwood/reconnotes.git'])
  write('opt/reconnotes/deploy/nodaro.service', '[Service]\nUser=nodaro\n')
  write('opt/reconnotes/scripts/update.sh', '#!/bin/sh\n')
  write('var/lib/reconnotes/reconnotes.db', 'notes')
  write('var/lib/reconnotes/reconnotes.db-wal', 'wal')
  write('etc/reconnotes.env', 'RECON_PORT=9123\nRECON_TOKEN=secret\n# keep me\n')
  fs.chmodSync(at('etc/reconnotes.env'), 0o600)
  write(
    'etc/systemd/system/reconnotes.service',
    '[Unit]\nDescription=Reconnotes sync server\n[Service]\nUser=reconnotes\nWorkingDirectory=/opt/reconnotes/apps/server\nEnvironmentFile=/etc/reconnotes.env\nEnvironment=RECON_DATA_DIR=/var/lib/reconnotes\nReadWritePaths=/var/lib/reconnotes /srv/extra\nMemoryMax=2G\n',
  )
  write('etc/systemd/system/reconnotes.service.d/override.conf', '[Service]\nEnvironment=RECON_TERMINAL=true\n')
  write('var/spool/cron/crontabs/reconnotes', '0 3 * * * true\n')
  fs.symlinkSync('/opt/reconnotes/scripts/update.sh', at('usr/local/bin/reconnotes-update'))

  const log = at('calls')
  const stub = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`, { mode: 0o755 })
  // the user is "renamed" by usermod: a marker file says which name exists
  stub('id', `[ "$1" = -u ] && { echo 0; exit 0; }; [ -e "${root}/user-renamed" ] && [ "$1" = nodaro ] && exit 0; [ ! -e "${root}/user-renamed" ] && [ "$1" = reconnotes ] && exit 0; exit 1`)
  stub('usermod', `touch "${root}/user-renamed"`)
  stub('groupmod', 'exit 0')
  stub('getent', 'exit 0')
  stub('chown', 'exit 0')
  stub('sleep', 'exit 0')
  stub('journalctl', 'exit 0')
  stub('curl', 'exit 0')
  stub('systemctl', `[ "$1" = cat ] && { [ -e "${root}/etc/systemd/system/$2.service" ]; exit; }; exit 0`)
  const run = () => spawnSync('bash', [SCRIPT], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NODARO_MIGRATE_ROOT: root }, encoding: 'utf8' })
  const read = (p: string) => fs.readFileSync(at(p), 'utf8')
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '')
  return { root, at, run, read, calls, code }
}

describe('scripts/migrate-to-nodaro.sh', () => {
  it('moves everything to the Nodaro names and leaves the old ones as aliases', () => {
    const s = oldServer()
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)

    // the code and the notes moved, the old paths are links to them
    expect(fs.existsSync(s.at('opt/nodaro/.git'))).toBe(true)
    expect(fs.readlinkSync(s.at('opt/reconnotes'))).toBe('/opt/nodaro')
    expect(fs.readlinkSync(s.at('var/lib/reconnotes'))).toBe('/var/lib/nodaro')
    expect(s.read('var/lib/nodaro/nodaro.db')).toBe('notes')
    expect(s.read('var/lib/nodaro/nodaro.db-wal')).toBe('wal')
    expect(execFileSync('git', ['-C', s.at('opt/nodaro'), 'remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()).toBe('https://github.com/seastwood/nodaro.git')

    // settings: new names, comments kept, still private; the old file kept aside
    expect(s.read('etc/nodaro.env')).toBe('NODARO_PORT=9123\nNODARO_TOKEN=secret\n# keep me\n')
    expect(fs.statSync(s.at('etc/nodaro.env')).mode & 0o777).toBe(0o600)
    expect(fs.existsSync(s.at('etc/reconnotes.env.reconnotes-old'))).toBe(true)

    // the unit: the user's own one with new names (their MemoryMax and extra path kept)
    const unit = s.read('etc/systemd/system/nodaro.service')
    expect(unit).toContain('Description=Nodaro sync server')
    expect(unit).toContain('User=nodaro')
    expect(unit).toContain('WorkingDirectory=/opt/nodaro/apps/server')
    expect(unit).toContain('EnvironmentFile=/etc/nodaro.env')
    expect(unit).toContain('Environment=NODARO_DATA_DIR=/var/lib/nodaro')
    expect(unit).toContain('ReadWritePaths=/var/lib/nodaro /srv/extra')
    expect(unit).toContain('MemoryMax=2G')
    expect(unit).not.toMatch(/reconnotes|RECON_/i)
    expect(s.read('etc/systemd/system/nodaro.service.d/override.conf')).toBe('[Service]\nEnvironment=NODARO_TERMINAL=true\n')
    expect(fs.readlinkSync(s.at('etc/systemd/system/reconnotes.service'))).toBe('nodaro.service')
    expect(fs.existsSync(s.at('etc/systemd/system/reconnotes.service.reconnotes-old'))).toBe(true)

    // user, crontab, commands
    expect(s.calls()).toContain('usermod -l nodaro -d /var/lib/nodaro reconnotes')
    expect(s.read('var/spool/cron/crontabs/nodaro')).toBe('0 3 * * * true\n')
    expect(fs.readlinkSync(s.at('usr/local/bin/nodaro-update'))).toBe('/opt/nodaro/scripts/update.sh')
    expect(fs.readlinkSync(s.at('usr/local/bin/reconnotes-update'))).toBe('nodaro-update')
    expect(s.read('usr/local/bin/nodaro-server')).toContain('/opt/nodaro/apps/server/dist/index.js')
    expect(fs.readlinkSync(s.at('usr/local/bin/reconnotes-server'))).toBe('nodaro-server')
    expect(s.calls()).toContain('systemctl stop reconnotes')
    expect(s.calls()).toContain('systemctl enable --now nodaro')
    expect(r.stdout).toContain('Nodaro runs on port 9123')
  })

  it('does nothing the second time (the aliases aren’t taken for an old install)', () => {
    const s = oldServer()
    expect(s.run().status).toBe(0)
    const before = s.calls()
    const r = s.run()
    expect(r.status, r.stdout + r.stderr).toBe(0)
    expect(r.stdout).toContain('Nothing to move')
    expect(s.calls().slice(before.length)).not.toContain('systemctl stop')
  })

  it('stops if both the old and the new folder are real', () => {
    const s = oldServer()
    fs.mkdirSync(s.at('opt/nodaro'))
    const r = s.run()
    expect(r.status).toBe(1)
    expect(r.stderr).toContain('Both')
    expect(fs.existsSync(s.at('opt/reconnotes/.git'))).toBe(true)
  })
})
