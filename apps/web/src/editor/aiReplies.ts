// AI to-dos (aiTask.tsx): the AI's lines under a to-do, two lines until opened, and the "📦 Put away" line's ×.
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { FINISHED_FOLDER, PUT_AWAY_MARK, SKILL_IDEA } from '@nodaro/core'
import { keyboardPlaced } from '../lib/keyboardGlide'
import { inlineEdit } from './inlineEdit'
import { namesCommit } from '../lib/review'
import { isSyncConfigured } from '../lib/settings'
import { onTap } from './noteButton'
import { skillIdeaBox } from './aiSkillIdea'
import { fullWhen, noteMadeAt, replyAt, whenLabel } from './replyTime'

/**
 * The lines under an AI's to-do (its ✅ result, ❓ question, 🚫 reason, your 💬 answers) can run long: each shows two
 * lines, and opens in full when you tap it or put the cursor in it (a read-only note: a tap opens and closes it).
 */
const REPLY = /^(✅|❓|💬|🚫|↩|❔|💡|👉|🧩)/
/** A chat thread: yours (💬 answers and messages, ❔ questions) on the right, the AI's (✅ ❓ 🚫 💡) on the left; ↩ is context. */
const MINE = /^(💬|❔)/
export const side = (t: string) => (MINE.test(t) ? 'mine' : t.startsWith('↩') ? 'context' : 'theirs')
/** 👉 For you: what the AI left you to do – always in full, and marked, so it isn't missed among the replies */
const NEEDS = /^👉/

/**
 * When each reply line of an item was written, by its index: its own time; for one from before they were kept, that of
 * the result note it links to, or (the last reply on a finished to-do) when the to-do finished. Else not known.
 */
function replyTimes(item: PMNode): Map<number, number> {
  const out = new Map<number, number>()
  const mark = item.attrs.aiStatus === 'done' ? '✅' : item.attrs.aiStatus === 'dropped' ? '🚫' : item.attrs.aiStatus === 'question' ? '❓' : null
  let lastMarked = -1
  // the reply the lines being read belong to (a long one goes on in the paragraphs after it)
  let reply = -1
  item.forEach((child, _o, i) => {
    if (i === 0 || child.type.name !== 'paragraph') return
    const text = child.textContent.trim()
    if (REPLY.test(text)) {
      reply = i
      const at = replyAt(child)
      if (at) out.set(i, at)
      if (mark && text.startsWith(mark)) lastMarked = i
    }
    if (reply < 0 || replyAt(item.child(reply)) || !/^(✅|🚫|💡|❓)/.test(item.child(reply).textContent.trim())) return
    // its own result note is what it ends with ("… → [[Result: …]]", then maybe its commit), not one it mentions
    const own = child.childCount && /→\s*\ufffc(\s*·\s*committed .*)?\s*$/.test(child.textBetween(0, child.content.size, '', '\ufffc'))
    if (!own) return
    let link: PMNode | null = null
    child.forEach((c) => {
      if (c.type.name === 'noteLink') link = c
    })
    const { noteId, title, item: todo } = (link as PMNode | null)?.attrs ?? {}
    const made = !todo && String(title ?? '').startsWith('Result: ') ? noteMadeAt(noteId as string) : null
    if (made) out.set(reply, made)
  })
  const at = Number(item.attrs.aiAt)
  if (lastMarked > 0 && !out.has(lastMarked) && at > 0) out.set(lastMarked, at)
  return out
}

/** The small line above a bubble: "Today 02:43". */
function timeLine(text: string, title: string, whose: string): HTMLElement {
  const el = document.createElement('div')
  el.className = `ai-reply-when ${whose}`
  el.contentEditable = 'false'
  el.textContent = text
  el.title = title
  return el
}

const ADDRESS = /\b(?:https?:\/\/|www\.)[^\s\ufffc<>"“”`]+/gi

/** The web addresses in a line's text: where each starts and ends (not the full stop or bracket after it). */
export function addressesIn(text: string): { from: number; to: number; href: string }[] {
  return [...text.matchAll(ADDRESS)].flatMap((m) => {
    let url = m[0]
    for (;;) {
      const last = url.at(-1)!
      const opens = { ')': '(', ']': '[', '}': '{' }[last]
      // (a bracket opened inside the address is part of it)
      if (opens ? url.split(last).length > url.split(opens).length : /[.,;:!?'’*…]/.test(last)) url = url.slice(0, -1)
      else break
    }
    if (!/^(https?:\/\/[^/]|www\.[^.]+\.)/i.test(url)) return []
    return [{ from: m.index, to: m.index + url.length, href: /^www/i.test(url) ? `https://${url}` : url }]
  })
}

/** Addresses in a reply are drawn as links (linkOpener.ts opens them); the saved text stays plain, for the AI to read. */
function addressLinks(line: PMNode, start: number): Decoration[] {
  // (one character for everything that isn't text, so places in it are places in the line)
  const text = line.textBetween(0, line.content.size, '', '\ufffc')
  return addressesIn(text).flatMap(({ from, to, href }) => {
    let plain = true
    line.nodesBetween(from, to, (n) => void (plain &&= !n.marks.some((k) => k.type.name === 'link' || k.type.name === 'code')))
    return plain ? [Decoration.inline(start + from, start + to, { nodeName: 'a', href, rel: 'noopener noreferrer' })] : []
  })
}

const repliesKey = new PluginKey<{ opened: Set<string>; decos: DecorationSet }>('aiReplies')

export function replies(doc: PMNode, sel: { from: number; to: number }, opened: Set<string>): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'taskItem') return true
    const aiId = node.attrs.aiId as string | null
    if (!aiId) return true
    // only the newest 👉 line gets the Reply button
    let lastNeeds = -1
    node.forEach((child, _o, i) => {
      if (i > 0 && child.type.name === 'paragraph' && NEEDS.test(child.textContent.trim())) lastNeeds = i
    })
    // the last ✅ line with a commit: what was changed can be looked at from there (all of the to-do's commits)
    let lastCommit = -1
    if (isSyncConfigured())
      node.forEach((child, _o, i) => {
        if (i > 0 && child.type.name === 'paragraph' && namesCommit(child.textContent.trim())) lastCommit = i
      })
    // the question it waits on: always in full, as you can't answer half of one
    let asks = -1
    if (node.attrs.aiStatus === 'question')
      node.forEach((child, _o, i) => {
        if (i > 0 && child.type.name === 'paragraph' && child.textContent.trim().startsWith('❓')) asks = i
      })
    const times = replyTimes(node)
    // (said once for lines of the same side written together: a ✅ and its 👉)
    let said = ''
    node.forEach((child, offset, i) => {
      const text = child.textContent.trim()
      if (i === 0 || child.type.name !== 'paragraph' || !REPLY.test(text)) return
      const from = pos + 1 + offset
      const to = from + child.nodeSize
      const inside = sel.from < to && sel.to > from
      const needs = NEEDS.test(text)
      // a skill it suggests: read it, and add it or not
      const idea = isSyncConfigured() && typeof child.attrs[SKILL_IDEA] === 'string' ? (child.attrs[SKILL_IDEA] as string) : null
      const open = needs || Boolean(idea) || i === asks || inside || opened.has(`${aiId}:${i}`)
      decos.push(Decoration.node(from, to, { class: `ai-reply ${side(text)}${needs ? ' needs' : ''}${needs && (!node.attrs.aiNeeds || node.attrs.aiLater) ? ' handled' : ''}${open ? ' open' : ''}`, 'data-ai-reply': `${aiId}:${i}` }))
      decos.push(...addressLinks(child, from + 1))
      const at = times.get(i)
      const whose = side(text)
      if (at && whose !== 'context') {
        // Each turn has its own italic signature. aiBy only describes the latest turn.
        const signature = child.maybeChild(1)
        const by = whose === 'theirs' && !needs && signature?.marks.some((m) => m.type.name === 'italic') && signature.text?.endsWith(':')
          ? signature.text.slice(0, -1) : ''
        const time = whenLabel(at)
        const when = by ? `${time} · ${by}` : time
        if (by || said !== `${whose} ${time}`) {
          const title = fullWhen(at)
          decos.push(Decoration.widget(from, () => timeLine(when, title, whose), { side: -1, ignoreSelection: true, key: `ai-when:${aiId}:${i}:${whose}:${when}` }))
        }
        said = `${whose} ${time}`
      } else said = ''
      if (i === lastCommit) decos.push(Decoration.widget(to, () => reviewButton(aiId), { side: -2, ignoreSelection: true, stopEvent: () => true, key: `ai-review:${aiId}` }))
      if (idea) decos.push(Decoration.widget(to, () => skillIdeaBox(idea), { side: -2, ignoreSelection: true, stopEvent: () => true, key: `ai-skill-idea:${idea}` }))
      // still over to you, on a finished to-do: answer right here, in the box at the bottom of this to-do
      if (i === lastNeeds && node.attrs.aiNeeds && node.attrs.aiStatus === 'done')
        decos.push(Decoration.widget(to - 1, replyButton, { side: 1, ignoreSelection: true, key: `ai-needs-reply:${aiId}` }))
    })
    return true
  })
  return DecorationSet.create(doc, decos)
}

/** "Review changes" under a ✅ line that names a commit: the code it changed, to comment on line by line. */
function reviewButton(aiId: string): HTMLElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'ai-review'
  b.contentEditable = 'false'
  b.textContent = 'Review changes'
  b.title = 'See what it changed in the code, and say what should be different'
  // (AiPillMenu.tsx knows which note this is)
  onTap(b, () => b.dispatchEvent(new CustomEvent('ai-review', { bubbles: true, detail: { aiId } })))
  return b
}

/** "Reply" at the end of a 👉 For you line: goes to the box at the bottom of the same to-do and puts the cursor in it. */
function replyButton(): HTMLElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = 'ai-needs-reply'
  b.contentEditable = 'false'
  b.textContent = 'Reply ↓'
  b.title = 'Reply in the box at the bottom of this to-do: it goes back to the AI with your reply'
  onTap(b, () => {
    const li = b.closest('li')
    // this to-do's own box, not one of a to-do nested in it
    const box = li && [...li.querySelectorAll<HTMLElement>('.ai-chat')].find((c) => c.closest('li') === li)
    const input = box?.querySelector<HTMLTextAreaElement>('textarea')
    if (!box || !input) return
    box.classList.add('opened')
    input.focus({ preventScroll: true })
    // (on a phone it glides there with the keyboard)
    if (!keyboardPlaced()) box.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
  return b
}

export let tapStart: { x: number; y: number } | null = null

/** A tap on a closed reply while the note isn't being typed in: open it, and don't focus the note. */
function openWithoutKeyboard(view: EditorView, e: Event): boolean {
  if (!view.editable || view.hasFocus()) return false
  const el = e.target as HTMLElement
  if (el.closest('a, button')) return false
  const reply = el.closest<HTMLElement>('[data-ai-reply]')
  if (!reply || reply.classList.contains('open') || !reply.dataset.aiReply) return false
  e.preventDefault()
  view.dispatch(view.state.tr.setMeta(repliesKey, reply.dataset.aiReply))
  return true
}

export function repliesPlugin() {
  return new Plugin<{ opened: Set<string>; decos: DecorationSet }>({
    key: repliesKey,
    state: {
      init: (_, state) => ({ opened: new Set(), decos: replies(state.doc, state.selection, new Set()) }),
      apply: (tr, old, before, state) => {
        const toggle = tr.getMeta(repliesKey) as string | undefined
        if (toggle === undefined && !tr.docChanged && !tr.selectionSet) return old
        // A task's first paragraph is its title. Typing there or outside a task only
        // shifts replies, provided the selection didn't enter or leave another line.
        const at = toggle === undefined && tr.docChanged && inlineEdit(tr)
        if (at && (at.depth === 1 || at.node(-1).type.name !== 'taskItem' || at.index(-1) === 0)
          && before.selection.$from.sameParent(at) && before.selection.$to.sameParent(at)
          && state.selection.$from.start() === at.start() && state.selection.$to.start() === at.start()) {
          return { opened: old.opened, decos: old.decos.map(tr.mapping, tr.doc) }
        }
        let opened = old.opened
        if (toggle) {
          opened = new Set(opened)
          if (opened.has(toggle)) opened.delete(toggle)
          else opened.add(toggle)
        }
        return { opened, decos: replies(state.doc, state.selection, opened) }
      },
    },
    // a note left open past midnight: "Today" becomes "Yesterday"
    view: (view) => {
      let day = new Date().toDateString()
      const timer = setInterval(() => {
        const now = new Date().toDateString()
        if (now === day || view.composing) return
        day = now
        view.dispatch(view.state.tr.setMeta(repliesKey, ''))
      }, 60_000)
      return { destroy: () => clearInterval(timer) }
    },
    props: {
      decorations: (state) => repliesKey.getState(state)?.decos,
      handleDOMEvents: {
        // a tap on a closed reply, with the keyboard down, only opens it: no cursor, so the phone's keyboard
        // stays down (a second tap, in the open reply, puts the cursor there to type)
        touchstart: (_view, e) => {
          const t = e.touches[0]
          tapStart = t && e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null
          return false
        },
        touchend: (view, e) => {
          const start = tapStart
          tapStart = null
          const t = e.changedTouches[0]
          if (!start || !t || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) return false
          return openWithoutKeyboard(view, e)
        },
        mousedown: (view, e) => openWithoutKeyboard(view, e),
      },
      // a read-only note has no cursor to open it: a tap does (links in it still work)
      handleClick: (view, _pos, e) => {
        if (view.editable || (e.target as HTMLElement).closest('a')) return false
        const key = (e.target as HTMLElement).closest<HTMLElement>('[data-ai-reply]')?.dataset.aiReply
        if (!key) return false
        view.dispatch(view.state.tr.setMeta(repliesKey, key))
        return true
      },
    },
  })
}

/**
 * The "📦 Put away: …" line left where finished AI to-dos were put away (lib/putAway.ts): an × at its end removes
 * the line (the put-away notes stay in their folder).
 */
const putAwayKey = new PluginKey<DecorationSet>('aiPutAway')

function putAwayLines(doc: PMNode): DecorationSet {
  const decos: Decoration[] = []
  doc.descendants((node, pos) => {
    if (node.type.name !== 'paragraph') return true
    if (!node.textContent.startsWith(PUT_AWAY_MARK)) return false
    let links = false
    node.forEach((c) => (links ||= c.type.name === 'noteLink'))
    if (!links) return false
    decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'ai-put-away' }))
    decos.push(
      Decoration.widget(
        pos + node.nodeSize - 1,
        (view) => {
          const b = document.createElement('button')
          b.type = 'button'
          b.className = 'ai-put-away-remove'
          b.contentEditable = 'false'
          b.textContent = '×'
          b.title = `Remove this line (the to-dos stay in “${FINISHED_FOLDER}”)`
          b.setAttribute('aria-label', 'Remove this line')
          b.addEventListener('mousedown', (e) => e.preventDefault())
          b.addEventListener('click', (e) => {
            e.preventDefault()
            e.stopPropagation()
            if (!view.editable) return
            // where the line is now (the note may have changed since it was drawn)
            const at = view.posAtDOM(b, 0)
            const $at = view.state.doc.resolve(at)
            for (let d = $at.depth; d > 0; d--) {
              const n = $at.node(d)
              if (n.type.name === 'paragraph' && n.textContent.startsWith(PUT_AWAY_MARK)) {
                view.dispatch(view.state.tr.delete($at.before(d), $at.after(d)))
                return
              }
            }
          })
          return b
        },
        { side: 1, ignoreSelection: true, key: `putaway:${pos}` },
      ),
    )
    return false
  })
  return DecorationSet.create(doc, decos)
}

export function putAwayLinePlugin() {
  return new Plugin<DecorationSet>({
    key: putAwayKey,
    state: {
      init: (_, state) => putAwayLines(state.doc),
      apply: (tr, old) => (tr.docChanged ? putAwayLines(tr.doc) : old),
    },
    props: { decorations: (state) => putAwayKey.getState(state) },
  })
}
