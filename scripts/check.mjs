/**
 * Everything CI checks (.github/workflows/ci.yml), on this machine, before a push:
 *
 *   npm run check
 *
 * The server only installs commits that passed CI, so one failing push holds back every update after it.
 * Steps that don't disturb each other run side by side; the startup times are measured alone, at the end.
 *
 * One difference with CI: the screens are only checked for things cut off by the screen's edge, not compared with
 * the baseline pictures (those are only comparable in CI's own browser image, see playwright.config.ts).
 *
 * Chromium's system libraries missing (a server without a desktop)? They're fetched with apt into a cache folder,
 * which needs no root.
 */
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from '@playwright/test'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const LIBS = path.join(os.homedir(), '.cache', 'nodaro-check', 'libs')
const LOGS = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-check-'))
// (8790, the share port, is taken where Nodaro itself runs)
const env = { ...process.env, NODARO_SHARE_PORT: '0' }
const failed = []
const running = new Set()
/** the ports the browser checks' own servers use */
const PORTS = [8811, 8813, 8814, 8821, 8822, 8829]

// stopped: so is everything it started (each step is a process group of its own)
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(s, () => {
    for (const c of running)
      try {
        process.kill(-c.pid, 'SIGTERM')
      } catch {
        /* just ended */
      }
    process.exit(130)
  })

const taken = (port) =>
  new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    s.on('connect', () => (s.destroy(), resolve(true)))
    s.on('error', () => resolve(false))
  })

/** runs one step; its output goes to a file, and the end of it is shown when it fails */
function step(name, args) {
  const started = Date.now()
  const file = path.join(LOGS, `${name.replace(/\W+/g, '-').toLowerCase()}.log`)
  const out = fs.openSync(file, 'w')
  return new Promise((resolve) => {
    let over = false
    const end = (ok, why = '') => {
      if (over) return
      over = true
      running.delete(child)
      fs.closeSync(out)
      console.log(`${ok ? '✓' : '✗'} ${name} (${Math.round((Date.now() - started) / 1000)} s)${why}`)
      if (!ok) {
        failed.push(name)
        console.log(fs.readFileSync(file, 'utf8').trimEnd().split('\n').slice(-40).map((l) => `    ${l}`).join('\n'))
        console.log(`    All of it: ${file}`)
      }
      resolve(ok)
    }
    const child = spawn('npm', ['run', '-s', ...args], { cwd: ROOT, env, stdio: ['ignore', out, out], detached: true })
    running.add(child)
    child.on('error', (e) => end(false, `: ${e.message}`))
    child.on('exit', (code, signal) => end(code === 0, signal ? `: stopped (${signal})` : ''))
  })
}

async function launches() {
  try {
    // (Playwright passes this process's own environment on)
    const b = await chromium.launch({ env, ...(env.CHROMIUM_PATH ? { executablePath: env.CHROMIUM_PATH } : {}) })
    await b.close()
    return ''
  } catch (e) {
    return String(e.message)
  }
}

/** '' when the browser starts, else why it doesn't */
async function browserProblem() {
  let why = await launches()
  if (!/shared librar|cannot open shared object/i.test(why)) return why
  if (!fs.existsSync(LIBS)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-check-debs-'))
    try {
      execFileSync('apt-get', ['download', 'libnspr4', 'libnss3'], { cwd: tmp, stdio: 'ignore' })
      const to = path.join(tmp, 'x')
      for (const f of fs.readdirSync(tmp).filter((n) => n.endsWith('.deb'))) execFileSync('dpkg-deb', ['-x', path.join(tmp, f), to])
      const usr = path.join(to, 'usr', 'lib')
      const arch = fs.readdirSync(usr).find((n) => n.endsWith('-linux-gnu'))
      fs.mkdirSync(path.dirname(LIBS), { recursive: true })
      // under another name first: a copy cut off halfway isn't taken for a whole one
      const part = `${LIBS}.${process.pid}`
      fs.cpSync(path.join(usr, arch ?? ''), part, { recursive: true, verbatimSymlinks: true })
      fs.renameSync(part, LIBS)
    } catch {
      return why
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }
  env.LD_LIBRARY_PATH = [LIBS, env.LD_LIBRARY_PATH].filter(Boolean).join(':')
  return launches()
}

// an old test server there would be tested instead of this code
const busy = (await Promise.all(PORTS.map(async (p) => ((await taken(p)) ? p : 0)))).filter(Boolean)
if (busy.length) {
  console.log(`Not started: port ${busy.join(', ')} is in use, by another check or a test server left behind.`)
  process.exit(1)
}

const shots = path.join(LOGS, 'screenshots')
const typecheck = step('Typecheck', ['typecheck'])
const server = step('Unit tests: server', ['test', '-w', '@nodaro/server'])
const web = step('Unit tests: core', ['test', '-w', '@nodaro/core']).then(() => step('Unit tests: web app', ['test', '-w', '@nodaro/web']))
const built = await step('Build', ['build'])
// (the browsers start after these: all of it at once leaves too little memory for a Nodaro running on the same machine)
await Promise.all([typecheck, server, web])

let browser = false
if (built) {
  const why = await browserProblem()
  browser = !why
  if (why) {
    failed.push('Browser checks (not run)')
    console.log(`✗ Browser checks not run: Chromium doesn't start. Try: npx playwright install chromium, and for missing system libraries sudo npx playwright install-deps chromium\n    ${why.split('\n').slice(0, 6).join('\n    ')}`)
  } else {
    // each has a server and a port of its own
    await Promise.all([
      step('End-to-end', ['e2e', '--', shots]),
      step('End-to-end features', ['e2e:features', '--', shots]),
      step('Screens: nothing cut off', ['e2e:visual', '--', '--ignore-snapshots']),
    ])
  }
}
if (browser) await step('Startup size and time', ['e2e:startup'])

console.log(failed.length ? `\nCI would fail: ${failed.join(', ')}` : '\nAll of CI’s checks pass.')
process.exit(failed.length ? 1 : 0)
