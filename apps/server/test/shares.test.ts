import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import * as Y from 'yjs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WORKSPACE_DOC, createFolder, createNote, getContent, getStrokes, noteDocName, placeNotes, setOrdered, updateFolder, updateNote } from '@nodaro/core'
import { loadConfig } from '../src/config'
import { createApp, type App } from '../src/app'

const TOKEN = 'test-token-0123456789abcdef'
let app: App
let base: string
let dir: string
/** the share port (shared things only) */
let sharePort: string

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaro-shares-'))
  app = createApp(loadConfig({ NODARO_TOKEN: TOKEN, NODARO_DATA_DIR: dir }), { backups: false })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', () => r()))
  base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  await new Promise<void>((r) => app.shareServer.listen(0, '127.0.0.1', () => r()))
  sharePort = `http://127.0.0.1:${(app.shareServer.address() as AddressInfo).port}`
})

afterAll(async () => {
  await app.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

const auth = { Authorization: `Bearer ${TOKEN}` }

describe('share links', () => {
  it('shows one note to anyone with the link, safely, until sharing stops', async () => {
    const png = fs.readFileSync(path.join(__dirname, '../../web/public/icon-180.png'))
    await fetch(`${base}/api/attachments/sharepic00001`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'image/png' }, body: new Uint8Array(png) })
    await fetch(`${base}/api/attachments/otherpic0001`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'image/png' }, body: new Uint8Array(png) })
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: 'sharenote001', title: 'Trip plan' }))
    await app.sync.change(noteDocName('sharenote001'), (doc) => {
      const p = new Y.XmlElement('paragraph')
      p.insert(0, [new Y.XmlText('Bring <script>alert(1)</script> snacks')])
      const img = new Y.XmlElement('image')
      img.setAttribute('attachmentId', 'sharepic00001')
      const d = new Y.XmlElement('drawing')
      d.setAttribute('drawingId', 'sharedraw001')
      getContent(doc).insert(0, [p, img, d])
      getStrokes(doc, 'sharedraw001').push([{ id: 's1', tool: 'pen', color: '#ff0000', size: 3, pts: [10, 10, 0.5, 300, 100, 0.5] }])
    })

    expect((await (await fetch(`${base}/api/notes/sharenote001/share`, { headers: auth })).json()).shared).toBe(false)
    const made = await (await fetch(`${base}/api/notes/sharenote001/share`, { method: 'POST', headers: auth })).json()
    expect(made.path).toMatch(/^\/s\/[A-Za-z0-9_-]{20,}$/)
    // sharing again gives the same link
    expect((await (await fetch(`${base}/api/notes/sharenote001/share`, { method: 'POST', headers: auth })).json()).path).toBe(made.path)

    const page = await fetch(base + made.path) // no key
    const html = await page.text()
    expect(page.status).toBe(200)
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(html).toContain('Bring &lt;script&gt;alert(1)&lt;/script&gt; snacks')
    expect(html).not.toContain('<script>')
    expect(html).toContain(`${made.path}/a/sharepic00001`)

    expect((await fetch(`${base}${made.path}/a/sharepic00001`)).status).toBe(200)
    expect((await fetch(`${base}${made.path}/a/otherpic0001`)).status).toBe(404) // not in this note
    const svg = await fetch(`${base}${made.path}/d/sharedraw001.svg`)
    expect(svg.headers.get('content-type')).toBe('image/svg+xml')
    expect(await svg.text()).toContain('fill="#ff0000"')

    // deleting the note hides it; stopping the share ends the link
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'sharenote001', { trashedAt: Date.now() }))
    expect((await fetch(base + made.path)).status).toBe(404)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'sharenote001', { trashedAt: null }))
    expect((await fetch(base + made.path)).status).toBe(200)
    await fetch(`${base}/api/notes/sharenote001/share`, { method: 'DELETE', headers: auth })
    expect((await fetch(base + made.path)).status).toBe(404)
    expect((await fetch(`${base}${made.path}/a/sharepic00001`)).status).toBe(404)
  })
})

describe('speaker notes', () => {
  it('stay out of a shared note, with the pictures only they have', async () => {
    const png = fs.readFileSync(path.join(__dirname, '../../web/public/icon-180.png'))
    for (const id of ['talkpicseen1', 'talkpicnotes', 'talkoriginal']) await fetch(`${base}/api/attachments/${id}`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'image/png' }, body: new Uint8Array(png) })
    await app.sync.change(WORKSPACE_DOC, (ws) => createNote(ws, { id: 'talknote0001', title: 'Talk' }))
    const el = (name: string, ...inside: (Y.XmlElement | string)[]) => {
      const e = new Y.XmlElement(name)
      e.insert(0, inside.map((x) => (typeof x === 'string' ? new Y.XmlText(x) : x)))
      return e
    }
    const p = (t: string) => el('paragraph', t)
    const pic = (id: string) => {
      const e = el('image')
      e.setAttribute('attachmentId', id)
      return e
    }
    await app.sync.change(noteDocName('talknote0001'), (doc) => {
      const deck = el('file')
      deck.setAttribute('original', 'true')
      deck.setAttribute('name', 'Talk.pptx')
      deck.setAttribute('attachmentId', 'talkoriginal')
      getContent(doc).insert(0, [
        p('Talk'), deck,
        el('blockquote', p('[!NOTES] hush'), p('secret one'), pic('talkpicnotes'), el('blockquote', p('[!NOTES]'), p('secret two'))),
        el('bulletList', el('listItem', p('open item'), el('blockquote', p('[!NOTES]'), p('secret three')))),
        el('blockquote', p('[!SLIDE] two columns'), p('open text')),
        el('blockquote', p('[!SLIDE] big words')),
        pic('talkpicseen1'),
      ])
    })
    const made = await (await fetch(`${base}/api/notes/talknote0001/share`, { method: 'POST', headers: auth })).json()
    const html = await (await fetch(base + made.path)).text()
    expect(html).toContain('open item')
    expect(html).toContain('open text')
    expect(html).not.toMatch(/secret|hush|\[!|two columns|big words|talkpicnotes/)
    expect((await fetch(`${base}${made.path}/a/talkpicseen1`)).status).toBe(200)
    expect((await fetch(`${base}${made.path}/a/talkpicnotes`)).status).toBe(404)
    expect(html).not.toContain('Talk.pptx')
    expect((await fetch(`${base}${made.path}/a/talkoriginal`)).status).toBe(404)
    // the note itself keeps them
    expect(getContent(app.sync.getDoc(noteDocName('talknote0001'))!).toString()).toContain('secret three')
  })
})

describe('a shared folder', () => {
  const para = (t: string) => {
    const p = new Y.XmlElement('paragraph')
    p.insert(0, [new Y.XmlText(t)])
    return p
  }
  const json = (method: string, url: string, body?: unknown) =>
    fetch(base + url, { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json() }))

  it('shows everything in it – subfolders, notes, pictures – on the share port, and nothing else', async () => {
    const png = fs.readFileSync(path.join(__dirname, '../../web/public/icon-180.png'))
    for (const a of ['soupphoto001', 'secretpic001']) await fetch(`${base}/api/attachments/${a}`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'image/png' }, body: new Uint8Array(png) })
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createFolder(ws, { id: 'recipes00001', name: 'Recipes' })
      createFolder(ws, { id: 'soups0000001', name: 'Soups', parentId: 'recipes00001' })
      createFolder(ws, { id: 'locked000001', name: 'Private', parentId: 'recipes00001' })
      updateFolder(ws, 'locked000001', { lock: { salt: 'aa', hash: 'bb', iter: 1 } })
      createFolder(ws, { id: 'mine00000001', name: 'Mine' })
      createNote(ws, { id: 'chili0000001', title: 'Chili', folderId: 'recipes00001' })
      createNote(ws, { id: 'soup00000001', title: 'Tomato soup', folderId: 'soups0000001' })
      createNote(ws, { id: 'hidden000001', title: 'Hidden', folderId: 'locked000001' })
      createNote(ws, { id: 'diary0000001', title: 'Diary', folderId: 'mine00000001' })
    })
    await app.sync.change(noteDocName('chili0000001'), (doc) => {
      const p = para('Serve with ')
      const toSoup = new Y.XmlElement('noteLink')
      toSoup.setAttribute('noteId', 'soup00000001')
      toSoup.setAttribute('title', 'Tomato soup')
      const toDiary = new Y.XmlElement('noteLink')
      toDiary.setAttribute('noteId', 'diary0000001')
      toDiary.setAttribute('title', 'Diary')
      p.insert(1, [toSoup, new Y.XmlText(' or '), toDiary])
      getContent(doc).insert(0, [para('Chili'), p])
    })
    await app.sync.change(noteDocName('soup00000001'), (doc) => {
      const img = new Y.XmlElement('image')
      img.setAttribute('attachmentId', 'soupphoto001')
      getContent(doc).insert(0, [para('Tomato soup'), img])
    })
    await app.sync.change(noteDocName('diary0000001'), (doc) => {
      const img = new Y.XmlElement('image')
      img.setAttribute('attachmentId', 'secretpic001')
      getContent(doc).insert(0, [para('Diary'), img])
    })
    await app.sync.change(noteDocName('hidden000001'), (doc) => void getContent(doc).insert(0, [para('Hidden')]))

    // a folder with a password can't be shared
    expect((await json('POST', '/api/share-people', { name: 'Sydney', item: { kind: 'folder', id: 'locked000001' } })).status).toBe(409)
    const res = await json('POST', '/api/share-people', { name: 'Sydney', item: { kind: 'folder', id: 'recipes00001' } })
    expect(res.status).toBe(200)
    const made = { body: res.body.person }
    expect(made.body).toMatchObject({ name: 'Sydney', hasPasscode: false })
    expect(made.body.url).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:8790/s/${made.body.id}$`))
    // her own pool, with the folder in it
    expect(res.body.pools.find((p: { id: string }) => p.id === made.body.pools[0])).toMatchObject({ name: 'Sydney', items: [{ kind: 'folder', id: 'recipes00001' }], members: [made.body.id] })
    const link = `${sharePort}/s/${made.body.id}`

    const top = await (await fetch(link)).text()
    expect(top).toContain('Recipes')
    expect(top).toContain('Soups')
    expect(top).toContain('Chili')
    expect(top).not.toContain('Private') // a folder with a password stays out
    expect(top).not.toContain('Diary')
    expect(top).not.toContain('<script')

    const sub = await (await fetch(`${link}/f/soups0000001`)).text()
    expect(sub).toContain('Tomato soup')
    expect(sub).toContain(`/s/${made.body.id}`) // the way back up
    expect((await fetch(`${link}/f/locked000001`)).status).toBe(404)
    expect((await fetch(`${link}/f/mine00000001`)).status).toBe(404)

    const chili = await (await fetch(`${link}/n/chili0000001`)).text()
    expect(chili).toContain(`<a href="/s/${made.body.id}/n/soup00000001">Tomato soup</a>`) // shared too: followed
    expect(chili).toContain('<span class="link">Diary</span>') // not shared: just its name
    expect((await fetch(`${link}/n/soup00000001/a/soupphoto001`)).status).toBe(200)
    expect((await fetch(`${link}/n/soup00000001/a/secretpic001`)).status).toBe(404)
    expect((await fetch(`${link}/n/diary0000001`)).status).toBe(404)
    expect((await fetch(`${link}/n/diary0000001/a/secretpic001`)).status).toBe(404)
    expect((await fetch(`${link}/n/hidden000001`)).status).toBe(404)

    // the share port has nothing else: no app, no API (not even with the key), no other notes' links
    for (const p of ['/', '/api/health', '/api/notes', '/index.html', '/sync', '/ca.crt']) expect((await fetch(sharePort + p, { headers: auth })).status).toBe(404)
    expect((await fetch(`${sharePort}/api/share-people`, { method: 'POST', headers: auth, body: '{}' })).status).toBe(404)

    // listed, with when it was last opened
    const list = await json('GET', '/api/shares')
    expect(list.body.people.find((r: { id: string }) => r.id === made.body.id).lastSeenAt).toBeGreaterThan(0)

    // a note moved out of the folder isn't shared any more
    await app.sync.change(WORKSPACE_DOC, (ws) => updateNote(ws, 'chili0000001', { folderId: 'mine00000001' }))
    expect((await fetch(`${link}/n/chili0000001`)).status).toBe(404)

    // stopped: gone
    await json('DELETE', `/api/share-people/${made.body.id}`)
    expect((await fetch(link)).status).toBe(404)
    expect((await fetch(`${link}/n/soup00000001/a/soupphoto001`)).status).toBe(404)
  })

  it('a passcode: asked once on each device, and a new one asks again', async () => {
    const made = { body: (await json('POST', '/api/share-people', { name: 'Sydney', passcode: 'tea-time', item: { kind: 'folder', id: 'soups0000001' } })).body.person }
    expect(made.body.hasPasscode).toBe(true)
    const link = `${sharePort}/s/${made.body.id}`
    const ask = await fetch(link)
    expect(await ask.text()).toContain('Enter the passcode')
    // its form may be sent here (only here: other pages allow no forms)
    expect(ask.headers.get('content-security-policy')).toContain("form-action 'self'")
    expect((await fetch(`${link}`, { headers: {} }).then((r) => r.headers.get('content-security-policy')))).not.toContain("form-action 'none'")
    expect((await fetch(`${link}/n/soup00000001`).then((r) => r.text()))).not.toContain('Tomato soup')
    expect((await fetch(`${link}/n/soup00000001/a/soupphoto001`)).status).toBe(404)

    const unlock = (passcode: string) =>
      fetch(`${link}/unlock`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ passcode }) })
    expect((await unlock('wrong')).status).toBe(401)
    const ok = await unlock('tea-time')
    expect(ok.status).toBe(303)
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]
    expect(ok.headers.get('set-cookie')).toContain('HttpOnly')
    expect(await (await fetch(link, { headers: { cookie } })).text()).toContain('Tomato soup')
    expect((await fetch(`${link}/n/soup00000001/a/soupphoto001`, { headers: { cookie } })).status).toBe(200)

    // a new passcode: asked again
    await json('PATCH', `/api/share-people/${made.body.id}`, { passcode: 'new-one' })
    expect(await (await fetch(link, { headers: { cookie } })).text()).toContain('Enter the passcode')
    // none: open to the link
    await json('PATCH', `/api/share-people/${made.body.id}`, { passcode: null })
    expect(await (await fetch(link)).text()).toContain('Tomato soup')
    expect((await json('PATCH', `/api/share-people/${made.body.id}`, { passcode: 'ab' })).status).toBe(400)
  })

  it('too many wrong passcodes: a pause', async () => {
    const made = { body: (await json('POST', '/api/share-people', { name: 'Someone', passcode: 'right-one', item: { kind: 'folder', id: 'soups0000001' } })).body.person }
    const link = `${sharePort}/s/${made.body.id}`
    const unlock = (passcode: string) => fetch(`${link}/unlock`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ passcode }) })
    for (let i = 0; i < 6; i++) expect((await unlock(`nope${i}`)).status).toBe(401)
    expect((await unlock('right-one')).status).toBe(429)
  })

  it('links use the address set in the app', async () => {
    expect((await json('PUT', '/api/share-address', { address: 'not an address' })).status).toBe(400)
    await json('PUT', '/api/share-address', { address: 'https://notes-sydney.example.com/' })
    const made = { body: (await json('POST', '/api/share-people', { name: 'Sydney', item: { kind: 'folder', id: 'soups0000001' } })).body.person }
    expect(made.body.url).toBe(`https://notes-sydney.example.com/s/${made.body.id}`)
    await json('PUT', '/api/share-address', { address: '' })
  })
})

describe('cook mode on a shared recipe', () => {
  const el = (name: string, kids: (Y.XmlElement | Y.XmlText)[] = [], attrs: Record<string, unknown> = {}) => {
    const e = new Y.XmlElement(name)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v as string)
    e.insert(0, kids)
    return e
  }
  const p = (t: string) => el('paragraph', [new Y.XmlText(t)])
  const json = (method: string, url: string, body?: unknown) =>
    fetch(base + url, { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json())

  it('a Cook mode button on a recipe; the page has its ingredients and steps, and runs only its own script', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createFolder(ws, { id: 'cookbook0001', name: 'Cookbook' })
      createNote(ws, { id: 'stew00000001', title: 'Stew', folderId: 'cookbook0001' })
      createNote(ws, { id: 'plain0000001', title: 'Shopping', folderId: 'cookbook0001' })
    })
    await app.sync.change(noteDocName('stew00000001'), (doc) => {
      getContent(doc).insert(0, [
        el('heading', [new Y.XmlText('Stew')], { level: 1 }),
        el('heading', [new Y.XmlText('Ingredients')], { level: 2 }),
        el('taskList', [el('taskItem', [p('2 carrots')], { checked: false }), el('taskItem', [p('1 <b>onion</b>')], { checked: false })]),
        el('heading', [new Y.XmlText('Steps')], { level: 2 }),
        el('orderedList', [el('listItem', [p('Chop everything.')]), el('listItem', [p('Simmer <script>alert(1)</script> 2 hours.')])]),
      ])
    })
    await app.sync.change(noteDocName('plain0000001'), (doc) => void getContent(doc).insert(0, [p('Milk')]))
    const made = (await json('POST', '/api/share-people', { name: 'Sydney', item: { kind: 'folder', id: 'cookbook0001' } })).person
    const link = `${sharePort}/s/${made.id}`

    // read in order: as it was dragged, a pinned note too
    const at = async () => ((html) => html.indexOf('>Stew<') < html.indexOf('Shopping<'))(await (await fetch(link)).text())
    await app.sync.change(WORKSPACE_DOC, (ws) => (setOrdered(ws, 'cookbook0001', true), placeNotes(ws, ['stew00000001'], 'cookbook0001', 'plain0000001'), updateNote(ws, 'plain0000001', { pinned: true })))
    expect(await at()).toBe(true)
    await app.sync.change(WORKSPACE_DOC, (ws) => void setOrdered(ws, 'cookbook0001', false))
    expect(await at()).toBe(false)

    const page = await (await fetch(`${link}/n/stew00000001`)).text()
    expect(page).toContain(`href="/s/${made.id}/n/stew00000001/cook"`)
    expect(await (await fetch(`${link}/n/plain0000001`)).text()).not.toContain('Cook mode')
    expect((await fetch(`${link}/n/plain0000001/cook`)).status).toBe(404)

    const cook = await fetch(`${link}/n/stew00000001/cook`)
    const html = await cook.text()
    expect(cook.status).toBe(200)
    expect(cook.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(html).toContain('<span>2 carrots</span>')
    expect(html).toContain('1 &lt;b&gt;onion&lt;/b&gt;')
    expect(html).toContain('Simmer &lt;script&gt;alert(1)&lt;/script&gt; 2 hours.')
    expect(html).not.toMatch(/<script>(?!<\/script>)/) // no script of its own: only the fixed file
    expect(html).toContain('<script src="/s/_/cook.js"></script>')
    expect(html).toContain(`href="/s/${made.id}/n/stew00000001"`) // back to the recipe

    const js = await fetch(`${sharePort}/s/_/cook.js`)
    expect(js.headers.get('content-type')).toContain('javascript')
    expect(await js.text()).toContain('wakeLock')
    // the other shared pages still run nothing
    expect((await fetch(`${link}/n/stew00000001`)).headers.get('content-security-policy')).not.toContain('script-src')

    // with a passcode: cook mode asks for it too
    await json('PATCH', `/api/share-people/${made.id}`, { passcode: 'carrots!' })
    expect(await (await fetch(`${link}/n/stew00000001/cook`)).text()).toContain('Enter the passcode')
  })

  it('a single shared recipe note has cook mode too', async () => {
    const made = await json('POST', '/api/notes/stew00000001/share')
    expect(await (await fetch(`${sharePort}${made.path}`)).text()).toContain(`href="${made.path}/cook"`)
    expect((await fetch(`${sharePort}${made.path}/cook`)).status).toBe(200)
  })
})

describe('share pools', () => {
  const json = (method: string, url: string, body?: unknown) =>
    fetch(base + url, { method, headers: { ...auth, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => r.json())
  const page = (link: string, p = '') => fetch(`${sharePort}/s/${link}${p}`).then((r) => r.text())

  it('more for the same person, others added to their pool, pools mixed – each link stays the same', async () => {
    await app.sync.change(WORKSPACE_DOC, (ws) => {
      createFolder(ws, { id: 'garden000001', name: 'Garden' })
      createFolder(ws, { id: 'trips0000001', name: 'Trips' })
      createFolder(ws, { id: 'work00000001', name: 'Work' })
      createNote(ws, { id: 'tomato000001', title: 'Tomatoes', folderId: 'garden000001' })
      createNote(ws, { id: 'lake00000001', title: 'Lake weekend', folderId: 'trips0000001' })
      createNote(ws, { id: 'plan00000001', title: 'Wedding plan', folderId: 'work00000001' })
      createNote(ws, { id: 'memo00000001', title: 'Memo', folderId: 'work00000001' })
    })
    for (const id of ['tomato000001', 'lake00000001', 'plan00000001', 'memo00000001']) await app.sync.change(noteDocName(id), (doc) => void getContent(doc).insert(0, [new Y.XmlElement('paragraph')]))

    // Sydney: the garden, in her own pool
    const sydney = (await json('POST', '/api/share-people', { name: 'Sydney', item: { kind: 'folder', id: 'garden000001' } })).person
    const herPool = sydney.pools[0]
    expect(await page(sydney.id)).toContain('Tomatoes') // one folder: straight into it

    // more for her: a folder and one note from elsewhere, same link
    await json('PUT', `/api/share-pools/${herPool}/items`, { kind: 'folder', id: 'trips0000001', shared: true })
    await json('PUT', `/api/share-pools/${herPool}/items`, { kind: 'note', id: 'plan00000001', shared: true })
    const home = await page(sydney.id)
    expect(home).toContain('Shared with Sydney')
    expect(home).toContain('Garden')
    expect(home).toContain('Trips')
    expect(home).toContain('Wedding plan')
    expect(home).not.toContain('Memo')
    expect(await page(sydney.id, '/n/plan00000001')).toContain('Wedding plan')
    expect((await fetch(`${sharePort}/s/${sydney.id}/n/memo00000001`)).status).toBe(404)
    expect((await fetch(`${sharePort}/s/${sydney.id}/f/work00000001`)).status).toBe(404)

    // Mom: her own pool (the trips), and Sydney's too
    const mom = (await json('POST', '/api/share-people', { name: 'Mom' })).person
    expect(await page(mom.id)).toContain('Nothing is shared here right now')
    const momPool = mom.pools[0]
    await json('PUT', `/api/share-pools/${momPool}/items`, { kind: 'note', id: 'memo00000001', shared: true })
    await json('PATCH', `/api/share-people/${mom.id}`, { pools: [momPool, herPool] })
    const momHome = await page(mom.id)
    expect(momHome).toContain('Memo')
    expect(momHome).toContain('Garden')
    expect(momHome).toContain('Wedding plan')
    // Sydney still doesn't see Mom's pool
    expect(await page(sydney.id)).not.toContain('Memo')

    // a pool made for both
    const both = (await json('POST', '/api/share-pools', { name: 'Family', members: [sydney.id, mom.id] })).pool
    expect(both.members.sort()).toEqual([sydney.id, mom.id].sort())

    // taken out: gone from both
    await json('PUT', `/api/share-pools/${herPool}/items`, { kind: 'folder', id: 'trips0000001', shared: false })
    expect((await fetch(`${sharePort}/s/${mom.id}/f/trips0000001`)).status).toBe(404)
    expect((await fetch(`${sharePort}/s/${sydney.id}/n/lake00000001`)).status).toBe(404)

    // Sydney's link stopped: Mom still sees Sydney's pool
    await json('DELETE', `/api/share-people/${sydney.id}`)
    expect((await fetch(`${sharePort}/s/${sydney.id}`)).status).toBe(404)
    expect(await page(mom.id)).toContain('Garden')
    // the pool deleted: no longer shared through it
    await json('DELETE', `/api/share-pools/${herPool}`)
    expect(await page(mom.id)).not.toContain('Garden')
  })

  it('folder links from before pools keep working, the same name sharing one pool', async () => {
    const { Shares } = await import('../src/shares')
    const db = app.store.db
    const ins = db.prepare('INSERT INTO shares (id, note_id, folder_id, name, created_at) VALUES (?, ?, ?, ?, ?)')
    ins.run('oldlinkAAAAAAAAAAAAAAA', '', 'garden000001', 'Gran', 1)
    ins.run('oldlinkBBBBBBBBBBBBBBB', '', 'work00000001', 'gran', 2)
    new Shares(app.store)
    const pools = (await json('GET', '/api/shares')).pools as { name: string; items: unknown[]; members: string[] }[]
    const gran = pools.find((p) => p.name === 'Gran')!
    expect(gran.members.sort()).toEqual(['oldlinkAAAAAAAAAAAAAAA', 'oldlinkBBBBBBBBBBBBBBB'])
    expect(gran.items).toHaveLength(2)
    const home = await page('oldlinkAAAAAAAAAAAAAAA')
    expect(home).toContain('Garden')
    expect(home).toContain('Work')
  })
})

it('keeps quiz results private, expires them before retention changes and allows deletion after removal', async () => {
  const note = 'quiznote0001'
  const deck = 'quizdeck0001'
  await app.sync.change(WORKSPACE_DOC, ws => createNote(ws, { id: note, title: 'Class' }))
  await app.sync.change(noteDocName(note), doc => {
    const block = new Y.XmlElement('flashcards')
    block.setAttribute('deckId', deck)
    block.setAttribute('quiz', JSON.stringify([{ id: 'a', q: 'What <now>?', answer: 'Secret' }]))
    getContent(doc).insert(0, [block])
  })
  const api = base + '/api/notes/' + note + '/quiz-links/' + deck
  const manage = async (body: object) => {
    const res = await fetch(api, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    expect(res.status).toBe(200)
    return res.json() as Promise<{ revision: string; url: string; results: { answers: { said: string[] }[] }[] }>
  }
  expect((await fetch(api, { method: 'POST', body: '{}' })).ok).toBe(false)
  const { revision, url } = await manage({ action: 'publish', days: 90 })
  const address = sharePort + new URL(url).pathname
  const html = await (await fetch(address)).text()
  expect(html).toContain('What &lt;now&gt;?')
  expect(html).not.toContain('Secret')
  const submission = html.match(/name="submission" value="([^"]+)"/)![1]
  const send = (name: string) => fetch(address, { method: 'POST', body: new URLSearchParams({ revision, submission, name, q0: 'a\r\n'.repeat(999) + 'xy' }) })
  expect((await send(' ')).status).toBe(400)
  expect((await send('Sam')).status).toBe(200)
  await send('Sam')
  const { results } = await manage({})
  expect(results).toHaveLength(1)
  expect(results[0].answers[0].said[0]).toBe('a\n'.repeat(999) + 'xy')
  app.store.db.prepare('UPDATE quiz_results SET at=?').run(Date.now() - 91 * 86400000)
  const extended = await manage({ action: 'days', days: 120, revision })
  expect(extended.results).toHaveLength(0)
  expect((await send('Sam')).status).toBe(409)
  await app.sync.change(noteDocName(note), doc => getContent(doc).delete(0, 1))
  expect((await fetch(address)).status).toBe(404)
  const list = await (await fetch(base + '/api/shares', { headers: auth })).json()
  expect(list.quizzes).toContainEqual(expect.objectContaining({ note, deck }))
  await manage({ action: 'stop', revision: extended.revision })
  expect((await manage({})).url).toBeUndefined()
})

it('gives a folder’s package to anyone with its link, until it is stopped, deleted or locked', async () => {
  const { writeZip } = await import('../src/zip')
  const folder = 'packfolder01'
  await app.sync.change(WORKSPACE_DOC, (ws) => {
    createFolder(ws, { id: folder, name: 'Course' })
    createFolder(ws, { id: 'packfolder02', name: 'Week 1', parentId: folder })
  })
  const zip = (title: string, of = folder) =>
    new Uint8Array(writeZip([{ name: 'nodaro-package.json', data: Buffer.from(JSON.stringify({ format: 'nodaro-package', version: 1, title, author: '<b>Pat</b>', description: '', made: 5, folders: [{ id: of, name: 'Course' }, { id: 'packfolder02', parent: of, name: 'Week 1' }], notes: [{ id: 'n1', folder: of, title: 'Secret title' }] })) }]))
  const api = `${base}/api/folders/${folder}/package-link`
  const put = (body: Uint8Array<ArrayBuffer>) => fetch(api, { method: 'PUT', headers: auth, body })
  expect((await fetch(api, { method: 'PUT', body: zip('A') })).ok).toBe(false)
  expect((await put(new Uint8Array(Buffer.from('not a zip')))).status).toBe(400)
  expect((await put(zip('A', 'otherfolder1'))).status).toBe(400)
  const { link } = await (await put(zip('A “course”'))).json()
  const page = sharePort + new URL(link.url).pathname
  const html = await (await fetch(page)).text()
  expect(html).toContain('A “course”')
  expect(html).toContain('&lt;b&gt;Pat')
  expect(html).not.toContain('Secret title')
  const got = await fetch(`${page}/download`)
  expect([got.headers.get('content-type'), got.headers.get('content-disposition')!.startsWith('attachment')]).toEqual(['application/zip', true])
  expect(new Uint8Array(await got.arrayBuffer())).toEqual(zip('A “course”'))
  // a new version: the same link
  expect((await (await put(zip('B'))).json()).link.url).toBe(link.url)
  expect(await (await fetch(page)).text()).toContain('>📦 B<')
  expect((await (await fetch(`${base}/api/shares`, { headers: auth })).json()).packages).toContainEqual(expect.objectContaining({ folder, title: 'B' }))
  // deleted or locked: nothing, and it's back when the folder is
  for (const shut of [{ trashedAt: 1 }, { lock: { salt: '0', hash: '0', iter: 1 } }]) {
    await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, folder, shut))
    for (const u of [page, `${page}/download`]) expect((await fetch(u)).status).toBe(404)
    await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, folder, { trashedAt: null, lock: null }))
    expect((await fetch(page)).status).toBe(200)
  }
  // a folder in it that got a password closes it too, and it says so
  await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, 'packfolder02', { lock: { salt: '0', hash: '0', iter: 1 } }))
  expect((await fetch(`${page}/download`)).status).toBe(404)
  expect((await (await fetch(api, { headers: auth })).json()).link).toMatchObject({ paused: true, title: 'B' })
  await app.sync.change(WORKSPACE_DOC, (ws) => updateFolder(ws, 'packfolder02', { lock: null }))
  expect((await fetch(`${page}/../packfolder01/download`)).status).toBe(404)
  expect((await fetch(page, { method: 'POST' })).status).toBe(404)
  await fetch(api, { method: 'DELETE', headers: auth })
  expect((await fetch(`${page}/download`)).status).toBe(404)
  expect(fs.readdirSync(path.join(dir, 'packages'))).toEqual([])
})
