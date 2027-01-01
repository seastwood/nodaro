import type { TocItem } from './foliate/view.js'
import { flatToc } from './words'

/**
 * When a chapter has been read (chapterQuiz.tsx offers a quiz about it then)
 * =========================================================================
 *
 * Going by the pages: on from a chapter's last page to the next one, by turning them (or the voice did). Not
 * when you go somewhere in Contents, leaf through quickly, or step back a page and on again. And not for what isn't really a
 * chapter: a part of one, a title page, the notes at the end.
 */

export interface Chapter {
  id: number
  label: string
}

/** What's in a book besides its chapters (in English: elsewhere its size tells most of them). */
const NOT_A_CHAPTER =
  /^(the )?(half[- ]?)?(cover|title( page)?|copyright.*|dedication|epigraph|(table of )?contents|toc|also by.*|other books.*|praise.*|about (the|this) .*|acknowledge?ments?|(end|foot)?notes( to .*)?|index|bibliography|(selected |further )?(references|sources|reading)|glossary|credits|colophon|permissions|newsletter.*|(list of )?(illustrations|figures|maps|tables))$/i

const fileOf = (t: TocItem) => (t.href ?? '').split('#')[0]

/**
 * For every item of the contents, the chapter it's in: itself, or the one it's a section of. An item inside
 * another is a chapter when it has a file of its own in the book (chapters of a part do, sections seldom), or is in
 * what's called a part. The first chapter can share its part's file.
 */
export function chaptersOf(toc: TocItem[]): number[] {
  const all = flatToc(toc)
  const out: number[] = []
  const up: number[] = []
  for (const [i, { item, depth }] of all.entries()) {
    up.length = depth
    const parent = up[depth - 1]
    const file = fileOf(item)
    // (a Kindle book's places say nothing of files: then only what's in a part)
    const inside = (parent !== undefined && all[parent].item.subitems) || []
    const above = parent === undefined ? '' : fileOf(all[parent].item)
    const ownFile = (t: TocItem) => !/^(kindle|filepos):/i.test(fileOf(t)) && Boolean(fileOf(t)) && fileOf(t) !== above && !inside.some((s) => s !== t && fileOf(s) === fileOf(t))
    const own = parent !== undefined && (/^(part|book|volume)\b/i.test(all[parent].item.label?.trim() ?? '') || ownFile(item) || (item === inside[0] && file === above && inside.some(ownFile)))
    out.push(parent === undefined || (own && out[parent] === parent) ? i : out[parent])
    up.push(i)
  }
  return out
}

/** about 1500 letters each (foliate's "locations"): shorter than this isn't worth a quiz */
const LEAST = 3
/** faster than this through one isn't reading */
const MS_EACH = 1000

export interface Seen {
  /** the item of the contents the page is in */
  toc: number | undefined
  /** how far in the book the page begins, and ends */
  from: number
  to: number
  /** the book's last page */
  end: boolean
  /** 'turned' to, 'jumped' to, or where you left off ('opened': here, or on another device) */
  how: 'turned' | 'jumped' | 'opened'
}

export class ChapterWatch {
  private readonly labels: { label: string; depth: number }[]
  private readonly chapters: number[]
  private now: { chapter: number; from: number; at: number; pages: number; resumed: boolean } | null = null
  private readonly told = new Set<number>()
  constructor(toc: TocItem[]) {
    this.labels = flatToc(toc).map(({ item, depth }) => ({ label: item.label?.trim() ?? '', depth }))
    this.chapters = chaptersOf(toc)
  }
  /** the chapter an item of the contents belongs to */
  chapterOf(toc: number | undefined): Chapter | null {
    const id = toc === undefined ? undefined : this.chapters[toc]
    return id === undefined ? null : { id, label: this.labels[id].label || 'This chapter' }
  }
  /** A page is shown. The chapter that was read with it, if one was. */
  see(s: Seen, time = Date.now()): Chapter | null {
    const chapter = this.chapterOf(s.toc)?.id ?? -1
    const was = this.now
    if (!was || s.how !== 'turned') {
      // (opened in the middle: what's before it was read another day)
      this.now = { chapter, from: s.from, at: time, pages: 0, resumed: s.how === 'opened' && s.from > 0 }
      return null
    }
    if (chapter === was.chapter) {
      was.pages++
      return s.end ? this.read(was, s.to, time, s.from) : null
    }
    this.now = { chapter, from: s.from, at: time, pages: 0, resumed: false }
    return chapter > was.chapter && !this.holds(was.chapter, chapter) ? this.read(was, s.from, time) : null
  }
  /** is the one inside the other (a chapter in its part)? */
  private holds(part: number, chapter: number): boolean {
    const top = this.labels[part]
    return Boolean(top) && this.labels.slice(part + 1, chapter + 1).every((c) => c.depth > top.depth)
  }
  private read(c: NonNullable<ChapterWatch['now']>, to: number, time: number, /** how far it must have been read by now */ by = to): Chapter | null {
    const size = to - c.from
    if (c.chapter < 0 || this.told.has(c.chapter) || time - c.at < (by - c.from) * MS_EACH || (!c.resumed && (c.pages < 1 || size < LEAST))) return null
    if (NOT_A_CHAPTER.test(this.labels[c.chapter].label)) return null
    this.told.add(c.chapter)
    return this.chapterOf(c.chapter)
  }
}
