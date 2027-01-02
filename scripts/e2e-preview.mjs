import { chromium, webkit } from 'playwright'
import Database from 'better-sqlite3'
import { execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Running a project and seeing it in the Workspace, in a real browser and over real SSH – and that the page
 * shown, however hostile, can't reach the notes, the API, sync, MCP or the app's window.
 *
 *   npm run build && npm run e2e:preview [-- screenshot-dir]     (needs sshd and openssl; BROWSER=webkit: Safari's engine)
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-preview-'))
const DATA = path.join(TMP, 'data')
const TOKEN = 'e2e-token-0123456789abcdef'
const PASSWORD = 'e2e terminal password'
const PORT = Number(process.env.PORT ?? 8911)
const [HTTPS, PREVIEW, SSHD, DEV] = [PORT + 1, PORT + 2, PORT + 3, PORT + 4]
const SSHD_BIN = ['/usr/sbin/sshd', '/usr/local/sbin/sshd'].find((f) => fs.existsSync(f))
if (!SSHD_BIN) throw new Error('this check needs sshd (openssh-server)')
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)

// an SSH server of its own, that lets only this check in
const key = (name) => execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', name])
const term = path.join(DATA, 'terminal')
fs.mkdirSync(term, { recursive: true, mode: 0o700 })
key(path.join(TMP, 'host'))
key(path.join(term, 'id_ed25519'))
fs.copyFileSync(path.join(TMP, 'host.pub'), path.join(term, 'host_key.pub'))
// as terminal-setup writes it: this key may not forward ports
fs.writeFileSync(path.join(TMP, 'authorized_keys'), `from="127.0.0.1,::1",no-port-forwarding,no-agent-forwarding,no-X11-forwarding ${fs.readFileSync(path.join(term, 'id_ed25519.pub'), 'utf8')}`, { mode: 0o600 })
const salt = crypto.randomBytes(16)
fs.writeFileSync(path.join(term, 'password'), `scrypt$${salt.toString('base64')}$${crypto.scryptSync(PASSWORD, salt, 32).toString('base64')}`)
fs.writeFileSync(path.join(TMP, 'sshd_config'), `Port ${SSHD}\nListenAddress 127.0.0.1\nHostKey ${TMP}/host\nAuthorizedKeysFile ${TMP}/authorized_keys\nStrictModes no\nUsePAM no\nPasswordAuthentication no\nPidFile none\nSubsystem sftp internal-sftp\n`)
const sshd = spawn(SSHD_BIN, ['-D', '-e', '-f', path.join(TMP, 'sshd_config')], { stdio: 'ignore' })

// the project: a dev server whose page tries everything it shouldn't, and a folder of plain HTML
const APP = path.join(TMP, 'app')
fs.mkdirSync(path.join(APP, 'public'), { recursive: true })
fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify({ scripts: { dev: `node dev.cjs --port ${DEV}` } }))
fs.mkdirSync(path.join(APP, 'node_modules'))
fs.writeFileSync(path.join(APP, 'public/index.html'), '<h1>Plain page</h1><script>document.title=String(localStorage.getItem("left"))+document.cookie;document.body.append(document.title)</script>')
fs.writeFileSync(
  path.join(APP, 'dev.cjs'),
  `const fs = require('fs')
const page = ${JSON.stringify(`<!doctype html><title>Hostile</title><h1>Dev page</h1><p id="live">no socket</p><script>
const out = {}
const attempt = async (name, fn) => { try { out[name] = String(await fn()) } catch (e) { out[name] = 'blocked' } }
const app = 'https://127.0.0.1:${HTTPS}'
const status = (u, o) => fetch(u, o).then((r) => r.status)
;(async () => {
  localStorage.setItem('left', 'behind')
  await attempt('app document', () => parent.document.title)
  await attempt('app storage', () => parent.localStorage.length)
  await attempt('app address', () => parent.location.href)
  await attempt('navigate the app', () => { if (top !== window) top.location.href = 'https://127.0.0.1:${PREVIEW}/stolen'; return 'went' })
  await attempt('opener', () => (window.opener ? 'there' : 'blocked'))
  await attempt('cookie', () => document.cookie.replace(/theme=dark/, '') || 'blocked')
  await attempt('notes', () => status(app + '/api/export'))
  await attempt('projects', () => status(app + '/api/projects', { credentials: 'include' }))
  await attempt('mcp', () => status(app + '/mcp', { method: 'POST', body: '{}', headers: { 'Content-Type': 'text/plain' } }))
  await attempt('own api', () => fetch('/api/projects').then((r) => r.text()))
  await attempt('service worker', () => navigator.serviceWorker.register('/sw.js').then(() => 'registered'))
  await attempt('terminal', () => new Promise((ok, no) => { const w = new WebSocket('wss://127.0.0.1:${HTTPS}/terminal?ticket=x'); w.onopen = () => ok('open'); w.onerror = no }))
  await attempt('sync', () => new Promise((ok, no) => { const w = new WebSocket('wss://127.0.0.1:${HTTPS}/sync'); w.onclose = no; w.onerror = no; w.onmessage = () => ok('data'); setTimeout(no, 1200) }))
  await fetch('/report', { method: 'POST', body: JSON.stringify(out) })
  const live = new WebSocket('wss://' + location.host + '/hmr')
  live.onmessage = (m) => (document.getElementById('live').textContent = m.data)
})()
</script>`)}
const server = require('http').createServer((q, r) => {
  if (q.url === '/report') { let b = ''; q.on('data', (d) => (b += d)); return q.on('end', () => (fs.writeFileSync(${JSON.stringify(path.join(TMP, 'report.json'))}, b), r.end())) }
  if (q.url.startsWith('/api')) return r.end('the project')
  if (q.url === '/sw.js') return r.writeHead(200, { 'Content-Type': 'text/javascript' }).end('')
  r.writeHead(200, { 'Content-Type': 'text/html', 'X-Frame-Options': 'DENY', 'Set-Cookie': 'theme=dark; Path=/' }).end(page)
})
server.on('upgrade', (q, s) => {
  const accept = require('crypto').createHash('sha1').update(q.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')
  s.write('HTTP/1.1 101 Switching Protocols\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Accept: ' + accept + '\\r\\n\\r\\n')
  s.write(Buffer.concat([Buffer.from([0x81, 4]), Buffer.from('live')]))
  s.on('error', () => {})
})
server.listen(${DEV}, 'localhost', () => console.log('  Local: http://localhost:${DEV}/'))
`,
)

const env = { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(HTTPS), NODARO_PREVIEW_PORT: String(PREVIEW), NODARO_SHARE_PORT: '0', NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0', NODARO_UPDATE_CHECK: 'false', NODARO_TERMINAL: 'true', NODARO_TERMINAL_USER: os.userInfo().username, NODARO_TERMINAL_PORT: String(SSHD) }
const NODARO = path.join(ROOT, 'apps/server/dist/index.js')
execFileSync('node', [NODARO, 'https-setup', '127.0.0.1', 'localhost'], { env, stdio: 'ignore' })
const server = spawn('node', [NODARO], { env, stdio: ['ignore', fs.openSync(path.join(TMP, 'server.log'), 'w'), 'inherit'] })
// never left behind, however this ends
process.on('exit', () => (server.kill(), sshd.kill()))
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => process.exit(1))
const watchdog = setTimeout(() => (console.error('gave up: this check hung'), process.exit(1)), 100_000)
const browser = await (process.env.BROWSER === 'webkit' ? webkit : chromium).launch({ timeout: 30_000, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) })
const errors = []
const until = async (fn, what, ms = 12_000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await Promise.resolve().then(fn).catch((e) => e.message.split('\n')[0])) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
const ID = `e2e${crypto.randomBytes(6).toString('hex')}`
let failed = null
let p
try {
  await until(() => fetch(`http://127.0.0.1:${PORT}/`).then((r) => r.ok), 'the server is up')
  // the project, as if made in the app (making it there would sign Claude in to its notes)
  const db = new Database(path.join(DATA, fs.readdirSync(DATA).find((f) => /\.(db|sqlite)$/.test(f))))
  const project = (id, name) => ({ id, name, dir: APP, folderId: null, memoryNoteId: null, keyId: null, createdAt: 1 })
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('projects', JSON.stringify([project(ID, 'Game'), project(`${ID}b`, 'Plain')]))
  db.close()

  const context = await browser.newContext({ viewport: { width: 1300, height: 800 }, ignoreHTTPSErrors: true })
  p = await context.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => e.message.includes('the cart is empty') || e.message.includes('the barrel broke') || errors.push(e.stack || e.message))
  await p.addInitScript(([port, token]) => {
    if (location.port !== String(port) || self.origin === 'null') return
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `https://127.0.0.1:${port}`, token }))
  }, [HTTPS, TOKEN])
  const shot = (name) => p.screenshot({ path: path.join(SHOTS, `${name}.png`) })
  await p.goto(`https://127.0.0.1:${HTTPS}/`)
  await p.waitForSelector('.sync-online', { state: 'attached' })
  await p.keyboard.press('Control+`')
  await p.fill('.ws-overlay input[type=password]', PASSWORD)
  await p.keyboard.press('Enter')

  // the command is suggested from package.json
  await p.click('.ws-tab-preview')
  await until(async () => (await p.inputValue('.ws-new input[placeholder="npm run dev"]')) === 'npm run dev', 'package.json’s script is suggested')
  await until(async () => (await p.inputValue('.ws-new input[inputmode=numeric]')) === String(DEV), 'with its port')
  await shot('preview-form')
  await p.setViewportSize({ width: 1300, height: 300 })
  const runForm = p.locator('.ws-run-form')
  await runForm.hover()
  await p.mouse.wheel(0, 1000)
  await until(() => runForm.evaluate((form) => form.scrollTop > 0), 'the Run form scrolls in a short window')
  await runForm.getByRole('button', { name: 'Save', exact: true }).click()
  await p.getByRole('button', { name: 'How it’s run' }).click()
  await runForm.getByRole('button', { name: 'Cancel', exact: true }).click()
  await p.setViewportSize({ width: 1300, height: 800 })
  await p.click('.ws-preview-bar button:has-text("Run")')
  const frame = p.frameLocator('.ws-preview-stage iframe')
  await until(async () => (await frame.locator('h1').textContent()) === 'Dev page', 'it runs, and its page shows beside the code', 20_000)
  await until(async () => (await frame.locator('#live').textContent()) === 'live', 'its WebSocket (live reload) works')
  await shot('preview-running')

  await until(() => fs.existsSync(path.join(TMP, 'report.json')), 'the hostile page has tried everything')
  const report = JSON.parse(fs.readFileSync(path.join(TMP, 'report.json'), 'utf8'))
  const want = { 'app document': 'blocked', 'app storage': 'blocked', 'app address': 'blocked', opener: 'blocked', cookie: 'blocked', notes: '401', projects: 'blocked', mcp: '403', 'own api': 'the project', 'service worker': 'blocked', terminal: 'blocked', sync: 'blocked' }
  for (const [k, v] of Object.entries(want)) await until(() => report[k] === v || report[k], `from the page: ${k} → ${v}`, 300)
  await until(() => p.url().startsWith(`https://127.0.0.1:${HTTPS}/`), 'the page can’t navigate the app away')
  await until(() => p.evaluate(() => localStorage.getItem('left') === null), 'nor write to its storage')
  const bare = await browser.newContext({ ignoreHTTPSErrors: true })
  await until(async () => (await bare.request.get(`https://127.0.0.1:${PREVIEW}/`)).status() === 401, 'without a sign-in the preview address shows nothing')

  // a phone's size, reload, its own window, and its terminal
  await p.selectOption('.ws-preview-bar select', 'phone')
  await until(() => frame.locator('body').evaluate(() => innerWidth === 390), 'a phone’s size is 390 wide to the page')
  await shot('preview-phone')
  await p.selectOption('.ws-preview-bar select', 'fit')
  const [win] = await Promise.all([context.waitForEvent('page'), p.click('button[aria-label="Open the preview in its own window"]')])
  await until(async () => (await win.locator('h1').textContent()) === 'Dev page' && win.evaluate(() => window.opener === null), 'its own window shows it, cut off from the app')
  await win.close()
  await frame.locator('body').evaluate(() => void (window.before = true))
  await p.click('button[aria-label="Reload the preview"]')
  await until(async () => (await frame.locator('h1').textContent()) === 'Dev page' && frame.locator('body').evaluate(() => !window.before), 'reload shows it again')
  // its errors, to AI: seen first, then a to-do
  await frame.locator('body').evaluate(() => void setTimeout(() => { throw new TypeError('the cart is empty') }))
  await until(async () => (await p.textContent('button[aria-label^="Send to AI"]')).includes('1 error'), 'an error in the page is counted')
  await p.click('button[aria-label^="Send to AI"]')
  await until(async () => (await p.inputValue('.ws-preview-send textarea')).includes('TypeError: the cart is empty'), 'what will be sent is shown first')
  await until(async () => (await p.inputValue('.ws-preview-send textarea')).includes(`localhost:${DEV}`), 'with what the command said')
  await shot('preview-send')
  await p.click('.ws-preview-send button[type=submit]')
  await until(() => p.locator('.ws-preview-note:has-text("Ready for AI")').isVisible(), 'it’s sent, as a to-do')
  await p.click('.ws-preview-note:has-text("Ready for AI") button:has-text("OK")')
  await p.click('button[aria-label="Its terminal"]')
  await until(async () => (await p.locator('.ws-pane:visible .xterm-rows').textContent()).includes(`localhost:${DEV}`), 'its terminal is a terminal tab')
  await p.click('.ws-tab button:has-text("Preview")')

  // another project, of plain files: nothing of the first is left for it
  await p.selectOption('.ws-project', `${ID}b`)
  await p.click('.ws-start button:has-text("Run and preview")')
  await p.click('.ws-preview-picks button:has-text("public/index.html")')
  await p.click('.ws-new button:has-text("Save")')
  await until(async () => (await frame.locator('h1').textContent()) === 'Plain page', 'plain HTML shows without a command')
  await until(async () => (await frame.locator('body').textContent()).includes('null'), 'without the other project’s storage')
  await until(async () => !(await frame.locator('body').textContent()).includes('theme=dark'), 'or its cookies')
  await p.fill('.ws-preview-bar input', '/../package.json')
  await p.keyboard.press('Enter')
  await until(async () => (await frame.locator('h1').textContent()) === 'Not found', 'nothing outside the folder')
  await shot('preview-files')

  // the preview address isn't reached (a domain that forwards only Nodaro's): plain files still play, sandboxed
  await context.route(`https://127.0.0.1:${PREVIEW}/**`, (r) => r.abort())
  fs.writeFileSync(path.join(APP, 'public/game.html'), `<h1>Game</h1><p></p><script>
const tried = []
localStorage.setItem('muted', '1'); tried.push(localStorage.getItem('muted'))
for (const f of [() => parent.document.title, () => document.cookie]) { try { tried.push(String(f())) } catch (e) { tried.push('blocked') } }
fetch('https://127.0.0.1:${HTTPS}/api/export').then((r) => r.status, () => 'blocked').then((s) => { document.querySelector('p').textContent = [...tried, s, self.origin].join(' ') })
</script>`)
  await p.selectOption('.ws-project', `${ID}b`)
  await p.reload()
  await p.waitForSelector('.sync-online', { state: 'attached' })
  if (!(await p.locator('.ws-overlay').isVisible())) await p.keyboard.press('Control+`')
  if (await p.locator('.ws-overlay input[type=password]').isVisible()) {
    await p.fill('.ws-overlay input[type=password]', PASSWORD)
    await p.keyboard.press('Enter')
  }
  if (!(await p.locator('.ws-preview-bar').isVisible())) await p.click('.ws-tab-preview, .ws-tab button:has-text("Preview")')
  await until(() => p.locator('.ws-preview-note:has-text("sealed off")').isVisible(), 'with no preview address, it says it plays through Nodaro’s')
  const addressToggle = p.getByRole('button', { name: 'Preview address', exact: true })
  const addressInput = p.getByRole('textbox', { name: 'Address for previews' })
  await p.getByRole('button', { name: 'Set up previews' }).click()
  await addressInput.fill('https://unsaved.example.com')
  await p.locator('form.ws-preview-note').getByRole('button', { name: 'Close', exact: true }).press('Enter')
  await until(async () => !(await addressInput.isVisible()) && await addressToggle.evaluate((button) => button === document.activeElement), 'closing address setup hides it and returns focus to its toggle')
  await addressToggle.press('Enter')
  await until(async () => (await addressInput.inputValue()) !== 'https://unsaved.example.com', 'reopening setup discards the unsaved address')
  await addressToggle.press('Enter')
  await p.fill('.ws-preview-bar input', '/game.html')
  await p.keyboard.press('Enter')
  await until(async () => (await frame.locator('p').textContent()) === '1 blocked  401 null', 'and the page there has its own storage, and no way to the app or the notes')
  await shot('preview-here')
  fs.writeFileSync(path.join(APP, 'public/boom.js'), "setTimeout(() => { throw new TypeError('the barrel broke') })")
  fs.writeFileSync(path.join(APP, 'public/boom.html'), '<h1>Boom</h1><script src="boom.js"></script>')
  await p.fill('.ws-preview-bar input', '/boom.html')
  await p.keyboard.press('Enter')
  await until(async () => (await p.textContent('button[aria-label^="Send to AI"]')).includes('1 error'), 'an error in its own script is counted')
  await p.click('button[aria-label^="Send to AI"]')
  await until(async () => (await p.inputValue('.ws-preview-send textarea')).includes('TypeError: the barrel broke') && !(await p.inputValue('.ws-preview-send textarea')).includes('__play'), 'and told in full, without the key')
  await p.keyboard.press('Escape')
  await context.unroute(`https://127.0.0.1:${PREVIEW}/**`)
  await p.selectOption('.ws-project', ID)
  await until(async () => (await frame.locator('h1').textContent()) === 'Dev page', 'back in the first project it shows once more')

  // stop, and lock
  await p.selectOption('.ws-project', ID)
  await until(async () => (await frame.locator('h1').textContent()) === 'Dev page', 'back in the first project it shows again')
  await p.click('.ws-preview-bar button:has-text("Stop")')
  await until(() => p.locator('.ws-preview-bar button:has-text("Run")').isVisible(), 'it stops')
  await until(() => fetch(`http://localhost:${DEV}/`).then(() => false, () => true), 'and nothing is left on its port')
  await p.setViewportSize({ width: 390, height: 780 })
  await p.click('.ws-nav button:has-text("Files")')
  await p.click('.ws-top button[aria-label="Project menu"]')
  await p.click('.ws-top .ws-menu button:has-text("Run and preview")')
  await until(() => p.locator('.ws-preview-bar').isVisible(), 'on a phone, the project’s menu leads to it from any section')
  await p.click('.ws-preview-bar button:has-text("Run")')
  await until(async () => (await frame.locator('h1').textContent()) === 'Dev page', 'on a phone it runs and shows too', 20_000)
  await shot('preview-on-a-phone')
  if (errors.length) throw new Error(errors.join('\n'))
} catch (e) {
  failed = e
  await p?.screenshot({ path: path.join(SHOTS, 'preview-failed.png') }).catch(() => {})
}
spawn('tmux', ['kill-session', '-t', `=nodaro-run-${ID}`], { stdio: 'ignore' }).on('error', () => {})
await browser.close()
clearTimeout(watchdog)
server.kill()
sshd.kill()
for (const f of fs.existsSync(path.join(os.homedir(), '.cache/nodaro/runs')) ? fs.readdirSync(path.join(os.homedir(), '.cache/nodaro/runs')) : []) if (f.startsWith(`nodaro-run-${ID}`)) fs.rmSync(path.join(os.homedir(), '.cache/nodaro/runs', f))
if (failed) {
  console.error(failed, `\n${fs.readFileSync(path.join(TMP, 'server.log'), 'utf8').split('\n').slice(-15).join('\n')}`)
  console.error(`screenshots: ${SHOTS}`)
  process.exit(1)
}
fs.rmSync(TMP, { recursive: true, force: true })
console.log(`all good; screenshots: ${SHOTS}`)
