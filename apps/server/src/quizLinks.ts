import { createHash, randomBytes } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { encryptedFolderOf, isReady, listFolders, markOf, noteDocName, noteQuizzes, WORKSPACE_DOC } from '@nodaro/core'
import { noteFilter } from './access'
import { esc, sharedDoc } from './shares'
import type { ShareContext } from './shareServer'
import type { Store } from './store'

const day = 86400000
const token = () => randomBytes(18).toString('base64url')
type Link = { id: string; note: string; deck: string; days: number; revision: string; digest: string }

export function setupQuizLinks(store: Store) {
  store.db.exec(`
    CREATE TABLE IF NOT EXISTS quiz_links (
      id TEXT PRIMARY KEY, note TEXT, deck TEXT, days INTEGER, revision TEXT, digest TEXT, UNIQUE(note, deck)
    );
    CREATE TABLE IF NOT EXISTS quiz_results (
      id TEXT PRIMARY KEY, link TEXT, name TEXT, at INTEGER, answers TEXT
    );
    CREATE INDEX IF NOT EXISTS quiz_by_link ON quiz_results(link, at);
  `)
  const prune = () => store.db.prepare('DELETE FROM quiz_results WHERE at <= ? - ? * (SELECT days FROM quiz_links WHERE id = link)').run(Date.now(), day)
  prune()
  const timer = setInterval(prune, 60000)
  timer.unref()
  return () => clearInterval(timer)
}

function source({ sync }: ShareContext, note: string, deck: string) {
  const meta = sync.noteMeta().get(note)
  const ws = sync.getDoc(WORKSPACE_DOC)
  if (!meta || meta.trashedAt || !ws || !noteFilter(sync)(note) || encryptedFolderOf(meta, listFolders(ws))) return
  const doc = sync.getDoc(noteDocName(note))
  const quiz = doc && noteQuizzes(sharedDoc(doc)).find(q => q.deckId === deck)
  const questions = quiz?.questions.filter(isReady)
  if (!questions?.length) return
  const title = quiz?.title || 'Quiz'
  const digest = createHash('sha256').update(JSON.stringify([title, questions])).digest('hex')
  return { title, questions, digest }
}

export function manageQuiz(ctx: ShareContext, base: string, note: string, deck: string, input: {
  action?: string; days?: number; result?: string; revision?: string; index?: number; mark?: number
}) {
  const db = ctx.store.db
  const current = source(ctx, note, deck)
  const lookup = () => db.prepare('SELECT * FROM quiz_links WHERE note=? AND deck=?').get(note, deck) as Link | undefined
  const link = lookup()
  // An extension must never bring back submissions that already expired.
  if (link) db.prepare('DELETE FROM quiz_results WHERE link=? AND at<=?').run(link.id, Date.now() - link.days * day)
  const { action, days, result, index, mark } = input
  if (action && (input.revision ?? '') !== (link?.revision ?? '')) return { error: 'This link changed. Refresh and try again.' }
  if (action === 'publish' || action === 'days') {
    if (!Number.isInteger(days) || days! < 1 || days! > 3650) return { error: 'Choose 1 to 3650 days.' }
    if (action === 'publish') {
      if (!current) return { error: 'Sync a finished quiz in an unlocked, unarchived note first.' }
      db.prepare(`INSERT INTO quiz_links VALUES (?,?,?,?,?,?)
        ON CONFLICT(note,deck) DO UPDATE SET revision=excluded.revision,digest=excluded.digest`)
        .run(token(), note, deck, days, token(), current.digest)
    } else if (link) {
      db.prepare('UPDATE quiz_links SET days=?,revision=? WHERE id=?').run(days, token(), link.id)
    }
  }
  if (link && action === 'stop') {
    db.transaction(() => {
      db.prepare('DELETE FROM quiz_results WHERE link=?').run(link.id)
      db.prepare('DELETE FROM quiz_links WHERE id=?').run(link.id)
    })()
  }
  if (link && action === 'delete') db.prepare('DELETE FROM quiz_results WHERE link=? AND id=?').run(link.id, String(result))
  if (link && action === 'mark' && Number.isInteger(index) && index! >= 0 && [0, 0.5, 1].includes(Number(mark))) {
    db.prepare("UPDATE quiz_results SET answers=json_set(answers,?,?) WHERE link=? AND id=?").run(`$[${index}].mark`, Number(mark), link.id, String(result))
  }
  const active = lookup()
  if (!active) return { results: [] }
  if (action === 'days') db.prepare('DELETE FROM quiz_results WHERE link=? AND at<=?').run(active.id, Date.now() - active.days * day)
  const rows = db.prepare('SELECT id,name,at,answers FROM quiz_results WHERE link=? ORDER BY at DESC').all(active.id) as { answers: string }[]
  return { url: base + '/s/quiz/' + active.id, revision: active.revision, days: active.days, paused: active.digest !== current?.digest,
    results: rows.map(row => ({ ...row, answers: JSON.parse(row.answers) })) }
}

export function quizLinks(store: Store) {
  return store.db.prepare('SELECT id, note, deck FROM quiz_links ORDER BY rowid DESC').all()
}

const rates = new Map<string, { until: number; count: number }>()
export async function studentQuiz(ctx: ShareContext, id: string, req: IncomingMessage) {
  const db = ctx.store.db
  const lookup = () => db.prepare('SELECT * FROM quiz_links WHERE id=?').get(id) as Link | undefined
  const link = lookup()
  if (!link) return
  const post = req.method === 'POST'
  const error = (status: number, message: string) => ({ status, title: 'Quiz', html: `<p>${message}</p>` })
  let form: URLSearchParams | undefined
  if (post) {
    if (req.headers['sec-fetch-site'] === 'cross-site') return error(403, 'Open the quiz before sending answers.')
    const now = Date.now()
    for (const [key, rate] of rates) if (rate.until <= now) rates.delete(key)
    const rate = rates.get(id) ?? { until: now + 60000, count: 0 }
    rates.set(id, rate)
    if (++rate.count > 150) return error(429, 'Please wait a minute and try again.')
    let body = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      body += chunk
      if (body.length > 256000) return error(413, 'These answers are too long. Go back and shorten them.')
    }
    form = new URLSearchParams(body)
    if (lookup()?.revision !== link.revision || form.get('revision') !== link.revision) return error(409, 'This quiz changed. Open the link again.')
  }
  const quiz = source(ctx, link.note, link.deck)
  if (!quiz || quiz.digest !== link.digest) return
  const { title, questions } = quiz
  if (!form) {
    const fields = questions.map(({ q, choices, right }, i) => {
      const multi = (right?.length ?? 0) > 1
      const options = choices?.map((choice, j) => choice ? `<label style="display:block;padding:6px"><input type="${multi ? 'checkbox' : 'radio'}" name="q${i}" value="${j}"> ${esc(choice)}</label>` : '').join('')
      return `<fieldset style="min-width:0;margin:1em 0"><legend>${i + 1}. ${esc(q)}</legend>${options ? (multi ? 'Choose all that apply.' : '') + options : `<textarea aria-label="Answer ${i + 1}" style="width:100%;font:inherit" name="q${i}" maxlength="2000"></textarea>`}</fieldset>`
    }).join('')
    return { status: 200, title, html: `<h1>${esc(title)}</h1><p>Your teacher will see your name and answers. Results are kept for ${link.days} day(s).</p>
      <form class="pass" style="max-width:none;overflow-wrap:anywhere" method="post">
      <input type="hidden" name="revision" value="${link.revision}">
      <input type="hidden" name="submission" value="${token()}">
      <label>Your name (a nickname is fine)<br><input style="max-width:100%" name="name" maxlength="100" required></label>
      ${fields}<button>Send answers</button></form>` }
  }
  const submission = form.get('submission') ?? ''
  if (!/^[A-Za-z0-9_-]{24}$/.test(submission)) return error(400, 'Open the quiz again.')
  const name = form.get('name')?.trim()
  if (!name || name.length > 100) return error(400, 'Go back and enter your name.')
  const answers = questions.map((q, i) => {
    const values = new Set(form.getAll('q' + i))
    const said = q.choices ? q.choices.filter((c, j) => c && values.has(String(j))) : [form.get('q' + i)?.replace(/\r\n?/g, '\n').trim().slice(0, 2000) || '']
    return { question: q.q, said, mark: markOf(q, said) }
  })
  const data = JSON.stringify(answers)
  const usage = db.prepare('SELECT count(*) AS n, sum(length(answers)) AS size FROM quiz_results WHERE link=?').get(id) as { n: number; size: number }
  if (usage.n >= 2000 || usage.size + data.length > 10000000) return error(429, 'This quiz is full. Tell your teacher.')
  db.prepare('INSERT OR IGNORE INTO quiz_results VALUES (?,?,?,?,?)').run(id + submission, id, name, Date.now(), data)
  return { status: 200, title, html: '<h1>Answers received</h1><p>You can close this page.</p>' }
}
