import { chromium } from 'playwright'
import * as Y from 'yjs'
import { HocuspocusProvider } from '@hocuspocus/provider'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Studying the due flash cards of every note in one session: the count, answers saved in each card's
 * own deck, one folder, at most 20 new cards a day, a locked folder, offline, a phone, and no server.
 *
 *   npm run build && npm run e2e:study [screenshot-dir]
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SHOTS = process.argv[2] ?? fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shots-'))
fs.mkdirSync(SHOTS, { recursive: true })
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-e2e-study-'))
const TOKEN = 'e2e-token-0123456789abcdef'
const PORT = 8891
const PASSWORD = 'correct horse battery'
if (await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)) throw new Error(`port ${PORT} is in use`)
// (first: if it can't start, no server is left running)
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
const server = spawn('node', [path.join(ROOT, 'apps/server/dist/index.js')], {
  env: { ...process.env, NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: DATA, NODARO_PORT: String(PORT), NODARO_HTTPS_PORT: String(PORT + 1), NODARO_WEB_DIR: path.join(ROOT, 'apps/web/dist'), NODARO_BACKUP_INTERVAL_HOURS: '0' },
  stdio: 'ignore',
})
for (let i = 0; i < 50 && !(await fetch(`http://127.0.0.1:${PORT}/`).then(() => true, () => false)); i++) await new Promise((r) => setTimeout(r, 200))
const errors = []
const until = async (fn, what, ms = 8000) => {
  const t = Date.now()
  let last
  while (Date.now() - t < ms) {
    if ((last = await fn()) === true) return console.log(`✓ ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`check failed: ${what} (${JSON.stringify(last)})`)
}
const DAY = 86_400_000
const old = (id, front) => ({ id, front, back: `${front} back`, box: 2, due: Date.now() - DAY })
const fresh = (id, front) => ({ id, front, back: `${front} back` })

const start = async (viewport, { sync = true, prepare, ...extra } = {}) => {
  const ctx = await browser.newContext({ viewport, ...extra })
  await prepare?.(ctx)
  const p = await ctx.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => errors.push(e.stack || e.message))
  await p.addInitScript(([port, token, sync]) => {
    localStorage.setItem('nodaro.tourSeen', '1')
    localStorage.setItem('nodaro.workspaceShown', JSON.stringify({ v: false }))
    if (sync) localStorage.setItem('nodaro.settings', JSON.stringify({ serverUrl: `http://127.0.0.1:${port}`, token }))
  }, [PORT, TOKEN, sync])
  await p.goto(`http://127.0.0.1:${PORT}/`)
  if (sync) await p.waitForSelector('.sync-online', { state: 'attached' })
  else await p.waitForSelector('.side-place')
  return p
}
const command = async (p, words, label) => {
  await p.keyboard.press('Control+k')
  await p.keyboard.type(words)
  await p.locator('.cp-list button').filter({ hasText: label }).first().click()
}
const newFolder = async (p, name) => {
  p.once('dialog', (d) => d.accept(name))
  await command(p, 'new folder', 'New folder')
  await p.waitForSelector(`.list-title:has-text("${name}")`)
}
/** a note with a deck in it (pasted, as a copied deck is) */
const addDeck = async (p, title, deck, cards) => {
  await p.click('.list-head button[aria-label="New note"]')
  await p.waitForTimeout(400)
  await p.click('.note-content')
  await p.keyboard.type(title)
  await p.keyboard.press('Enter')
  await p.evaluate(([deck, cards]) => {
    const el = document.createElement('div')
    el.dataset.flashcards = 'x'
    el.dataset.title = deck
    el.dataset.cards = JSON.stringify(cards)
    const data = new DataTransfer()
    data.setData('text/html', el.outerHTML)
    document.querySelector('.note-content').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }, [deck, cards])
  await p.waitForSelector('.fc-block')
  await p.waitForSelector(`.note-row .note-title:has-text("${title}")`)
}
/** Flash cards' own button, or More with it inside (its count is on it) */
const place = (p) => p.locator('.side-place[title*="lash cards"], .side-place:has-text("Flash cards")')
const study = async (p) => {
  const more = (await place(p).getAttribute('aria-haspopup')) === 'menu'
  await place(p).click()
  if (more) await p.locator('.menu.floating button', { hasText: 'Flash cards' }).click()
}
const buttons = async (p) => (await p.locator('.side-place .folder-name').allTextContents()).join()
const count = async (p) => (await place(p).locator('.count').textContent({ timeout: 300 }).catch(() => '')) || '0'
const folderMenu = async (p, name, label) => {
  const row = p.locator('.folder-row[data-folder]', { hasText: name })
  await row.hover()
  await row.locator('.row-menu').click()
  await p.locator('.menu.floating button', { hasText: label }).click()
}
const card = async (p) => (await p.locator('.study-all .fc-text').textContent()).trim()
/** answer every card, and say which there were */
const studyAll = async (p, grade = 'good') => {
  const seen = []
  await p.waitForSelector('.study-all .fc-card, .study-all .fc-finished')
  while (await p.locator('.study-all .fc-card').count()) {
    seen.push(await card(p))
    await p.locator('.study-all .fc-show').click()
    await p.locator(`.study-all .fc-${grade}`).click()
  }
  return seen.sort()
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b) || a

let failed = null
try {
  const withServer = async () => {
    const p = await start({ width: 1300, height: 820 })
    const shot = (name, page = p) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })
    await newFolder(p, 'German')
    if (await place(p).count()) throw new Error('Flash cards shows without any deck')
    await addDeck(p, 'Animals', 'Pets', [old('1', 'Hund'), fresh('2', 'Katze'), { ...fresh('3', 'Later'), box: 3, due: Date.now() + 3 * DAY }])
    await until(async () => same(await count(p), '2'), 'the side panel counts what is due')
    await newFolder(p, 'Physics')
    await addDeck(p, 'Forces', '', [old('1', 'Newton')])
    await until(async () => same(await count(p), '3'), 'over every note')
    await until(async () => same(await buttons(p), 'All Notes,Tasks,Chats,Workspace,Jobs,More'), 'six buttons at most, the rest under More')
    await place(p).click()
    await until(async () => same(await p.locator('.menu.floating button').count(), 3), 'More has the Calendar, Flash cards and Books')
    await shot('more')
    await p.locator('.menu.floating button', { hasText: 'Calendar' }).click()
    await until(async () => (await p.locator('.side-place.active').textContent()).includes('More'), 'More shows that you are in the Calendar')
    await p.locator('.side-place', { hasText: 'All Notes' }).click()

    await folderMenu(p, 'German', 'Study flash cards (2 due)')
    await until(async () => same((await p.locator('.study-all h2').textContent()).trim(), 'Flash cards: German'), 'one folder')
    await until(async () => same(await card(p), 'Hund'), 'a card to repeat comes before a new one')
    await until(async () => same((await p.locator('.study-from').textContent()).trim(), 'Pets · Animals'), 'with where it is from')
    await shot('card')
    await p.keyboard.press('Space')
    await p.keyboard.press('1')
    await until(async () => same(await card(p), 'Katze'), 'missed with the keys: on to the next')
    await p.keyboard.press('Escape')
    await until(async () => same(await p.locator('.study-all').count(), 0), 'Escape closes it')

    await study(p)
    const seen = await studyAll(p)
    if (same(seen, ['Hund', 'Katze', 'Newton']) !== true) throw new Error(`studied ${seen}`)
    await shot('done')
    await p.click('.study-all button:has-text("Finish")')
    await until(async () => same(await count(p), '0'), 'all answered: none due')
    await p.locator('.folder-row', { hasText: 'German' }).click()
    await p.locator('.note-row', { hasText: 'Animals' }).click()
    await until(async () => same((await p.locator('.fc-count').textContent()).trim(), '3 cards · 0 due'), 'saved in its own deck')

    // in the note: when each answer brings the card back, and a wish to remember more brings it back sooner
    const easy = async () => {
      await p.locator('.fc-deck button', { hasText: 'Study' }).click()
      await p.locator('.fc-deck .fc-show').click()
      return (await p.locator('.fc-deck .fc-easy span').textContent()).trim()
    }
    await p.locator('.fc-deck button', { hasText: 'Cards' }).click()
    await p.locator('.fc-deck button', { hasText: 'Select' }).click()
    for (const n of [2, 3]) await p.locator(`.fc-deck [aria-label="Select card ${n}"]`).check()
    p.once('dialog', (d) => d.accept())
    await p.locator('.fc-deck .fc-danger').click()
    await until(async () => same((await p.locator('.fc-count').textContent()).trim(), '1 card · 0 due'), 'one card left')
    await p.locator('.fc-deck .fc-selbar button', { hasText: 'Done' }).count().then((n) => n && p.locator('.fc-deck .fc-selbar button', { hasText: 'Done' }).click())
    const usual = await easy()
    await p.locator('.fc-deck button', { hasText: 'Stop' }).click()
    await p.locator('button[aria-label="Settings"], button:has-text("Settings")').first().click()
    await p.locator('.settings-pane label', { hasText: 'Cards to still remember' }).locator('select').selectOption('0.8')
    await shot('goal')
    await p.keyboard.press('Escape')
    await p.locator('.settings-pane').waitFor({ state: 'detached' })
    const longer = await easy()
    if (usual === longer) throw new Error(`the goal changes nothing: ${usual}`)
    console.log(`✓ the goal changes when a card comes back (${usual}, then ${longer})`)
    await shot('grades')
    await p.locator('.fc-deck .fc-easy').click()
    await until(async () => (await p.locator('.fc-deck .fc-finished').count()) === 1, 'answered in the note')
    const list = new Y.Doc()
    const lists = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: 'workspace', document: list, token: TOKEN })
    const id = () => [...list.getMap('notes').entries()].find(([, n]) => n.get('title') === 'Animals')?.[0]
    await until(async () => Boolean(id()), 'the note is on the server')
    const doc = new Y.Doc()
    const reads = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: `note:${id()}`, document: doc, token: TOKEN })
    await until(async () => same([...doc.getMap('cards').keys()], ['1']) === true && doc.getXmlFragment('content').toString().includes('mem'), 'what is remembered of the card is in the deck and kept in the note')
    reads.destroy()
    lists.destroy()

    // another device: the answers are there; offline it studies too, and sends it later
    const phone = await start({ width: 390, height: 780 }, { hasTouch: true, isMobile: true })
    await until(async () => (await place(phone).count()) === 1 && same(await count(phone), '0'), 'a new device counts them by itself, none due', 15000)
    await p.locator('.folder-row', { hasText: 'German' }).click()
    await addDeck(p, 'Many', 'Words', Array.from({ length: 30 }, (_, i) => fresh(`w${i}`, `Word ${i}`)))
    // (this device had one new card today, Katze)
    await until(async () => same(await count(p), '19'), 'at most 20 new cards a day')
    await phone.reload()
    await until(async () => same(await count(phone), '20'), 'the phone has the new deck', 15000)
    await phone.context().setOffline(true)
    await study(phone)
    await phone.waitForSelector('.study-all .fc-card')
    await until(async () => phone.evaluate(() => document.querySelector('.study-body').scrollWidth <= innerWidth), 'it fits a phone')
    await shot('phone', phone)
    const words = await studyAll(phone)
    if (words.length !== 20) throw new Error(`${words.length} new cards`)
    await phone.click('.study-all button:has-text("10 more new cards")')
    if ((await studyAll(phone)).length !== 10) throw new Error('10 more')
    console.log('✓ offline: 20 new cards, then the other 10 on request')
    await phone.context().setOffline(false)
    await until(async () => same((await p.locator('.fc-count').textContent()).trim(), '30 cards · 0 due'), 'sent once it is online again', 30000)

    // a tablet that gets the note list but no note's text, and nothing more once it knows a folder is encrypted
    const held = { on: true, cut: false, sockets: [] }
    const tablet = await start({ width: 1000, height: 780 }, {
      prepare: (ctx) => ctx.routeWebSocket(/\/sync/, (ws) => {
        const server = ws.connectToServer()
        held.sockets.push(ws)
        ws.onMessage((m) => void (held.cut || server.send(m)))
        server.onMessage((m) => {
          if (held.cut) return
          const s = Buffer.from(m).toString('latin1')
          // (each message starts with its document's name, after its length)
          if (held.on && s.slice(1, 6) === 'note:') return
          ws.send(m)
          // the folder's lock, with its wrapped key: the titles are sealed only after it
          if (held.on && s.includes('salt')) held.cut = true
        })
      }),
    })
    // locked and encrypted: left out until it's unlocked
    await newFolder(p, 'Vault')
    await addDeck(p, 'Secrets', 'Private', [old('1', 'Hidden')])
    await until(async () => same(await count(p), '1'), 'a card in a folder to be locked')
    await tablet.locator('.folder-row', { hasText: 'Vault' }).click()
    await tablet.waitForSelector('.note-row .note-title:has-text("Secrets")')
    await folderMenu(p, 'Vault', 'Lock with password…')
    const dialog = p.locator('.dialog-backdrop')
    for (const box of await dialog.locator('input[type="password"]').all()) await box.fill(PASSWORD)
    const encrypt = dialog.locator('input[type="checkbox"]')
    if (await encrypt.count()) await encrypt.first().check()
    await dialog.locator('button[type="submit"], button.primary').first().click()
    await dialog.waitFor({ state: 'detached' })
    await p.waitForTimeout(2500)
    await study(p)
    await until(async () => same(await card(p), 'Hidden'), 'unlocked: its cards are there')
    await p.click('.study-all button[aria-label="Close"]')
    // the tablet still lists the readable title, without the text: unlocking there must not replace it
    if (!held.cut) throw new Error('the tablet never got the lock')
    await tablet.locator('.folder-row', { hasText: 'Vault' }).click()
    await tablet.locator('.dialog-backdrop input[type="password"]').fill(PASSWORD)
    await tablet.keyboard.press('Enter')
    await tablet.waitForSelector('.note-row')
    await tablet.waitForTimeout(5000)
    await until(async () => (await tablet.locator('.note-row .note-title').first().textContent()).includes('Secrets'), 'unlocking where the title is still readable and the text isn’t here keeps the title')
    held.on = held.cut = false
    for (const ws of held.sockets) await ws.close().catch(() => {})
    await tablet.locator('.note-row', { hasText: 'Secrets' }).click()
    await tablet.waitForSelector('.fc-block', { timeout: 30000 })
    await until(async () => (await p.locator('.note-row .note-title').first().textContent()).includes('Secrets'), 'and so it is everywhere once its text arrives')
    // as the server has the note list
    const list = new Y.Doc()
    const client = new HocuspocusProvider({ url: `ws://127.0.0.1:${PORT}/sync`, name: 'workspace', document: list, token: TOKEN })
    const notes = list.getMap('notes')
    await until(async () => same([...notes.values()].filter((n) => n.get('title') === 'Secrets').length, 0) === true && notes.size > 0, 'its title isn’t readable on the server')
    // a device that has the note list but not yet the note's text: unlocking there must leave its title alone
    await phone.click('.study-all button:has-text("Finish")').catch(() => {})
    await phone.locator('.folder-row', { hasText: 'Vault' }).waitFor()
    await phone.context().setOffline(true)
    await phone.locator('.folder-row', { hasText: 'Vault' }).click()
    await phone.locator('.dialog-backdrop input[type="password"]').fill(PASSWORD)
    await phone.keyboard.press('Enter')
    await phone.waitForSelector('.note-row .note-title:has-text("Secrets")')
    await phone.waitForTimeout(7000)
    await until(async () => (await phone.locator('.note-row .note-title').first().textContent()).includes('Secrets'), 'counting an encrypted note that isn’t here yet keeps its title')
    // a note that really has no text (its title readable) is sealed all the same
    const secret = [...notes.values()].find((n) => n.get('sealedMeta'))
    const ghost = new Y.Map(Object.entries({ id: 'ghostnote0001', title: 'Ghost', snippet: '', folderId: secret.get('folderId'), order: 99, createdAt: 1, updatedAt: 1, pinned: false, trashedAt: null }))
    notes.set('ghostnote0001', ghost)
    await folderMenu(p, 'Vault', 'Lock now')
    await until(async () => same(await count(p), '0'), 'locked: not counted')
    await study(p)
    await until(async () => (await p.locator('.study-all .fc-finished').textContent()).includes('Nothing is due'), 'nor studied')
    await p.click('.study-all button[aria-label="Close"]')
    await p.locator('.folder-row', { hasText: 'Vault' }).click()
    await p.locator('.dialog-backdrop input[type="password"]').fill(PASSWORD)
    await p.keyboard.press('Enter')
    await until(async () => same(await count(p), '1'), 'unlocked again: counted without opening its note', 15000)
    await until(async () => same([ghost.get('title'), Boolean(ghost.get('sealedMeta'))], ['Encrypted note', true]), 'a note that is really empty is sealed', 15000)
    client.destroy()
    await study(p)
    await studyAll(p)
    await p.click('.study-all button:has-text("Finish")')
    await until(async () => same(await count(p), '0'), 'and its answer is saved')
  }
  const alone = async () => {
    const p = await start({ width: 1300, height: 820 }, { sync: false })
    await newFolder(p, 'Local')
    await addDeck(p, 'Old deck', 'Deck', [old('1', 'Uno'), old('2', 'Dos')])
    await until(async () => same(await count(p), '2'), 'no server: counted')
    await until(async () => same(await buttons(p), 'All Notes,Calendar,Flash cards,Books'), 'with room for all, there is no More')
    await p.waitForTimeout(1000)
    // as from a version that didn't count cards yet
    await p.evaluate(() => new Promise((done, no) => {
      const open = indexedDB.open('nodaro-meta')
      open.onsuccess = () => {
        const tx = open.result.transaction('texts', 'readwrite')
        const all = tx.objectStore('texts').getAll()
        all.onsuccess = () => all.result.forEach(({ cards, ...t }) => tx.objectStore('texts').put(t))
        tx.oncomplete = () => (open.result.close(), done())
        tx.onerror = no
      }
    }))
    await p.reload()
    await until(async () => same(await count(p), '2'), 'no server: notes from before are counted by themselves', 15000)
    await study(p)
    if (same(await studyAll(p), ['Dos', 'Uno']) !== true) throw new Error('no server: other cards')
    await p.click('.study-all button:has-text("Finish")')
    await until(async () => same(await count(p), '0'), 'no server: answers saved')
  }
  const results = await Promise.allSettled([withServer(), alone()])
  const bad = results.find((r) => r.status === 'rejected')
  if (bad) throw bad.reason
  if (errors.length) throw new Error(`page errors:\n${errors.join('\n')}`)
  console.log(`\nAll good. Screenshots: ${SHOTS}`)
} catch (e) {
  failed = e
  console.error(e)
  for (const [k, c] of browser.contexts().entries()) for (const [i, pg] of c.pages().entries()) await pg.screenshot({ path: path.join(SHOTS, `failed-${k}-${i}.png`) }).catch(() => {})
  console.error('Screenshots:', SHOTS, errors)
} finally {
  await browser.close()
  server.kill()
  fs.rmSync(DATA, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
