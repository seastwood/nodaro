import { noteFields } from './noteFields'
import * as Y from 'yjs'
import { getContent, getTranscripts } from './schema'
import { readCards, cardImages } from './flashcards'
import { boxOf, boxWords, isSpeakerBox } from './boxes'
import { readQuestions, shownChoices } from './quiz'

/**
 * Block-level node names; a newline is emitted after each so extracted text
 * keeps its paragraph structure.
 */
const BLOCKS = new Set([
  'paragraph',
  'heading',
  'listItem',
  'taskItem',
  'blockquote',
  'codeBlock',
  'image',
  'audio',
  'drawing',
  'horizontalRule',
])

export interface ExtractedNote {
  /** first non-empty line */
  title: string
  /** the text colour the whole title is written in (one of the toolbar's, var(--tc-…)), or null */
  titleColor: string | null
  /** short preview after the title */
  snippet: string
  /** everything searchable: typed text, transcripts, image/audio text */
  text: string
  /** attachment ids referenced by the note */
  attachments: string[]
  /** drawing ids embedded in the note */
  drawings: string[]
  /** #tags in the note's text (including recognised handwriting), lower case, without # */
  tags: string[]
  /** ids of the notes this note links to ([[…]] links) */
  links: string[]
}

/**
 * #tags: a # followed by a letter, then letters/digits/-/_, at the start or
 * after a space or bracket – so "C#", "#1", "#1a" and URLs with #anchors don't
 * count. Colour codes don't either (isColorCode). The one rule for what a tag
 * is: use findTags / extractTags / isTag rather than a pattern of your own.
 */
const TAG = /(^|[\s(\[{,;:])#(\p{L}[\p{L}\p{N}_-]*)/gu

/**
 * A CSS colour (#fff, #c0ffee, #aabbcc): 3, 4, 6 or 8 hex digits. Words that
 * happen to be all hex letters (#cafe, #decade) stay tags, unless they're a
 * repeating pattern no word has.
 */
function isColorCode(tag: string): boolean {
  if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(tag)) return false
  return /\d/.test(tag) || /^(.)\1+$|^(..)\2\2+$|^(?:(.)\3){3,4}$/i.test(tag)
}

/** Every #tag in the text, in order: where its # is, and the tag as written (without #). */
export function findTags(text: string): { index: number; tag: string }[] {
  const out: { index: number; tag: string }[] = []
  for (const m of text.matchAll(TAG)) {
    const tag = m[2].replace(/[-_]+$/, '')
    if (tag.length <= 40 && !isColorCode(tag)) out.push({ index: m.index + m[1].length, tag })
  }
  return out
}

/** Can this word (without #) be a tag? */
export function isTag(word: string): boolean {
  return findTags(`#${word}`)[0]?.tag === word
}

/** #tags in the text, but not those only ever written as links (to a site's tag page). */
function tagsOutsideLinks(text: string, linked: string[]): string[] {
  if (!linked.length) return extractTags(text)
  const count = (t: string) => {
    const n = new Map<string, number>()
    for (const { tag } of findTags(t)) n.set(tag.toLocaleLowerCase(), (n.get(tag.toLocaleLowerCase()) ?? 0) + 1)
    return n
  }
  const inLinks = count(linked.join(' \n '))
  const all = count(text)
  return extractTags(text).filter((t) => (all.get(t) ?? 0) > (inLinks.get(t) ?? 0))
}

export function extractTags(text: string): string[] {
  return [...new Set(findTags(text).map((t) => t.tag.toLocaleLowerCase()))].sort()
}

/** #tags in Markdown: not those in code blocks or inline code. */
export function extractMarkdownTags(md: string): string[] {
  return extractTags(md.replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\1[^\n]*$|(?![\s\S]))/gm, '``').replace(/(`+)(?!`)[^\n]*?[^`\n]\1(?!`)/g, '``'))
}

/** Stands in for a # inside code while a note's text is gathered, so it isn't read as a tag (a character text never has). */
const CODE_HASH = '\uFDD0'
/** the # of #ai-context and #ai-skill, which make a note tell your AI something */
const AI_TAG_HASH = /#(?=ai-(?:context|skill))/giu

/**
 * Pull plain text out of a note document. Works on the server (no DOM) and in
 * the browser. Handwriting transcripts and image OCR text are included so a
 * single search covers everything in the note.
 */
export function extractNote(doc: Y.Doc, extraText: Record<string, string> = {}): ExtractedNote {
  const lines: string[] = []
  /** the lines only the one presenting sees: found by them, but never the note's first words (a shared folder shows those) */
  const spoken = new Set<number>()
  let forSpeaker = false
  const attachments: string[] = []
  const drawings: string[] = []
  const links = new Set<string>()
  /** text that's a link: a web page's own tags (#docker as a link to its tag page) aren't yours */
  const linked: string[] = []
  /** the files the note was made from, by name: found by them, but not the note's first words */
  const originals: { name: string; spoken: boolean }[] = []
  const transcripts = getTranscripts(doc)
  let cur = ''
  /** the text colours in the current line ('' = none), until the title's line is found */
  let colors = new Set<string>()
  let titleColors: Set<string> | null = null

  const flush = () => {
    if (forSpeaker) spoken.add(lines.length)
    lines.push(cur)
    if (!forSpeaker && !titleColors && cur.trim()) titleColors = colors
    colors = new Set()
    cur = ''
  }

  /** a coloured box just begun: "Warning" is read, not "[!WARNING]" */
  let box: ReturnType<typeof boxWords> = null
  const walk = (node: Y.XmlElement | Y.XmlText | Y.XmlFragment, inCode = false) => {
    if (node instanceof Y.XmlText) {
      for (const op of node.toDelta() as { insert: unknown; attributes?: Record<string, unknown> }[]) {
        if (typeof op.insert !== 'string') continue
        const code = inCode || Boolean(op.attributes?.code)
        const words = box ? box.name + op.insert.slice(box.length) : op.insert
        box = null
        cur += code ? words.replaceAll('#', CODE_HASH) : words
        if (op.attributes?.link && !code) linked.push(op.insert)
        if (!titleColors && !forSpeaker && op.insert.trim()) colors.add(String((op.attributes?.textStyle as { color?: unknown } | null | undefined)?.color ?? ''))
      }
      return
    }
    if (node instanceof Y.XmlElement) {
      const name = node.nodeName
      if (name === 'blockquote') {
        box = boxWords(node)
        const kind = boxOf(node)?.kind
        if (!forSpeaker && kind && isSpeakerBox(kind)) {
          forSpeaker = true
          node.toArray().forEach((child, i) => {
            // (a slide mark is its first line only)
            if (i === 1 && kind === 'slide') forSpeaker = false
            walk(child as Y.XmlElement)
          })
          // (a file or a deck at its end is still on the line: not with what comes after)
          if (cur) flush()
          forSpeaker = false
          return
        }
      }
      if (name === 'taskItem') cur += node.getAttribute('checked') === true || node.getAttribute('checked') === 'true' ? '[x] ' : '[ ] '
      if (name === 'hardBreak') {
        flush()
        return
      }
      if (name === 'image' || name === 'audio' || name === 'file') {
        const id = node.getAttribute('attachmentId') as string | undefined
        if (id) {
          attachments.push(id)
          const t = extraText[id] ?? transcripts.get(`att:${id}`)
          // (words in a picture or a recording don't make the note one your AI goes by: it may be anyone's)
          if (t) cur += t.replace(AI_TAG_HASH, CODE_HASH)
        }
        const alt = (node.getAttribute('alt') as string | undefined) ?? (node.getAttribute('name') as string | undefined)
        if (alt && node.getAttribute('original')) originals.push({ name: alt, spoken: forSpeaker })
        else if (alt) cur += (cur ? ' ' : '') + alt
      }
      if (name === 'picture') {
        // a picture still to be made: found by its description
        const asked = node.getAttribute('asked') as string | undefined
        if (asked) cur += (cur ? ' ' : '') + asked
        return
      }
      if (name === 'model3d') {
        // a 3D model: found by its name; its picture and model files (every version) go along offline and in exports
        const files = [node.getAttribute('png'), node.getAttribute('glb')]
        try {
          for (const v of JSON.parse(String(node.getAttribute('versions') ?? '[]')) as { glb?: string; png?: string | null }[]) files.push(v.glb, v.png ?? undefined)
        } catch {
          /* no versions */
        }
        for (const f of new Set(files)) if (typeof f === 'string' && f) attachments.push(f)
        const t = node.getAttribute('title') as string | undefined
        if (t) cur += (cur ? ' ' : '') + t
        return
      }
      if (name === 'flashcards') {
        // a flash card deck: found by its title and its cards
        const t = node.getAttribute('title') as string | undefined
        const cards = readCards(node.getAttribute('cards'))
        // its cards' pictures go along offline and in exports, like an image block's
        attachments.push(...cardImages(cards))
        // (a quiz: by its questions and choices. Not by its answers: the first words of a note are shown where it's shared)
        const asked = readQuestions(node.getAttribute('quiz')).map((q) => [q.q, ...shownChoices(q).map((c) => c.text)].join(' '))
        cur = [cur, t, ...cards.map((c) => `${c.front} ${c.back}`), ...asked].filter(Boolean).join(' ')
        return
      }
      if (name === 'tracker') {
        // a tracker: found by its name
        const t = node.getAttribute('name') as string | undefined
        if (t) cur += (cur ? ' ' : '') + t
        return
      }
      if (name === 'video') {
        // found by its title
        const t = node.getAttribute('title') as string | undefined
        if (t) cur += (cur ? ' ' : '') + t
        return
      }
      if (name === 'dueDate') {
        const d = node.getAttribute('date') as string | undefined
        const t = node.getAttribute('time') as string | undefined
        if (d) cur += ` !${d}${t ? `@${t}` : ''}`
        return
      }
      if (name === 'noteLink') {
        const id = node.getAttribute('noteId') as string | undefined
        if (id) links.add(id)
        const title = (node.getAttribute('label') as string | undefined) || (node.getAttribute('title') as string | undefined)
        if (title) cur += title
        return
      }
      if (name === 'drawing') {
        const id = node.getAttribute('drawingId') as string | undefined
        if (id) {
          drawings.push(id)
          const t = transcripts.get(id)
          if (t) cur += t
        }
      }
    }
    node.toArray().forEach((child) => walk(child as Y.XmlElement | Y.XmlText, inCode || (node instanceof Y.XmlElement && node.nodeName === 'codeBlock')))
    if (node instanceof Y.XmlElement && BLOCKS.has(node.nodeName)) flush()
  }

  walk(getContent(doc))
  if (cur) flush()
  for (const o of originals) {
    if (o.spoken) spoken.add(lines.length)
    lines.push(o.name)
  }

  const tags = tagsOutsideLinks(lines.map((l) => l.trim()).join('\n'), linked)
  const nonEmpty = lines.map((l) => l.replaceAll(CODE_HASH, '#').trim()).filter(Boolean)
  const shown = lines.flatMap((l, i) => (spoken.has(i) ? [] : [l.replaceAll(CODE_HASH, '#').trim()])).filter(Boolean)
  const title = (shown[0] ?? '').replace(/^\[[ x]\] /, '').slice(0, 200)
  const snippet = shown
    .slice(1)
    .map((l) => l.replace(/^\[[ x]\] /, ''))
    .join(' ')
    .slice(0, 200)
  // the values of its folder's fields: found by them, but never its title or first words
  const values = Object.values(noteFields(doc))
  for (const v of values) if (typeof v === 'object') links.add(v.note)
  const text = [...nonEmpty, ...values.map((v) => (typeof v === 'object' ? v.title : typeof v === 'boolean' ? '' : String(v))).filter(Boolean)].join('\n')
  // pasted colours are left out: they're a web page's, not a choice
  const [only, ...others] = titleColors ?? []
  const titleColor = only && !others.length && /^var\(--tc-[a-z]+\)$/.test(only) ? only : null
  return { title, titleColor, snippet, text, attachments, drawings, tags, links: [...links] }
}

/** Spoken text (one long run) → paragraphs of a few sentences each. */
export function speechToParagraphs(text: string): string {
  const sentences = text
    .replace(/\s+/g, ' ')
    .trim()
    .match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g)
  if (!sentences) return text.trim()
  const paras: string[] = []
  let cur = ''
  for (const s of sentences.map((x) => x.trim()).filter(Boolean)) {
    cur = cur ? `${cur} ${s}` : s
    if (cur.length > 320) {
      paras.push(cur)
      cur = ''
    }
  }
  if (cur) paras.push(cur)
  return paras.join('\n\n')
}
