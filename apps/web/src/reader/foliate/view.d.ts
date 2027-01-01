// The part of foliate-js the reader uses (view.js).
export interface TocItem {
  id?: number
  label?: string
  href?: string
  subitems?: TocItem[] | null
}
export interface Section {
  id?: unknown
  load?: () => Promise<string | null> | string | null
  unload?: () => void
  createDocument?: () => Promise<Document> | Document
  size?: number
  linear?: string
  cfi?: string
}
export interface Book {
  metadata?: { title?: unknown; author?: unknown; language?: unknown; subject?: unknown; belongsTo?: { series?: unknown } }
  sections: Section[]
  toc?: TocItem[] | null
  dir?: string
  rendition?: { layout?: string }
  transformTarget?: EventTarget
  /** which part of the book a contents entry is in, and what in it */
  splitTOCHref?: (href: string) => unknown[] | Promise<unknown[]>
  getTOCFragment?: (doc: Document, fragment: unknown) => unknown
  getCover?: () => Promise<Blob | null> | Blob | null
  /** EPUB only: a file inside the book */
  loadText?: (name: string) => Promise<string | null> | null
  destroy?: () => void
}
export interface Place {
  fraction?: number
  cfi: string
  range?: Range | null
  section?: { current: number; total: number }
  /** in steps of about 1500 letters: where the page begins and ends */
  location?: { current: number; next: number; total: number }
  /** minutes left, roughly */
  time?: { section: number; total: number }
  tocItem?: TocItem | null
  pageItem?: TocItem | null
}
export interface Renderer extends HTMLElement {
  setStyles?: (css: string | [string, string]) => void
  next: (distance?: number) => Promise<void>
  prev: (distance?: number) => Promise<void>
  getContents: () => { doc: Document; index?: number; overlayer?: { hitTest: (at: { x: number; y: number }, skip?: (key: string) => boolean) => [string, Range] | [] } }[]
  /** pages of text, scrolling: moves them by this much */
  drag?: (dy: number) => void
  scrollToAnchor?: (anchor: Range) => Promise<void>
  /** fixed pages: one or two at a time, and which way they're read. The page shown stays */
  setLayout?: (o: { pages?: 'auto' | 'one' | 'two'; rtl?: boolean }) => void
  /** fixed pages: how large they are, and would be to fit */
  readonly scale?: number
  readonly fitScale?: number
  /** fixed pages: zooms about a place in the window (`passing`: until the page is turned) */
  zoomAt?: (scale: number, x: number, y: number, o?: { passing?: boolean }) => void
  zoomTo?: (scale: number, x: number, y: number, o?: { passing?: boolean; ms?: number }) => void
  /** fixed pages: how far a page larger than the screen still goes on that way */
  room?: (way: 'left' | 'right' | 'up' | 'down') => number
  /** fixed pages: is a touch one to leave alone? */
  ignoreTouch?: () => boolean
  /** fixed pages: the ones laid out now. A child of the view with slot="page-<n>" lies over page n */
  readonly laidOut?: number[]
  readonly start?: number
  readonly end?: number
  readonly viewSize?: number
  readonly atStart?: boolean
  readonly atEnd?: boolean
  nextSection?: () => Promise<void>
  prevSection?: () => Promise<void>
}
export type SearchHit = { cfi: string; excerpt: { pre: string; match: string; post: string } }
export type SearchStep = 'done' | { progress: number } | { label: string; subitems: SearchHit[] }
export class View extends HTMLElement {
  book: Book
  renderer: Renderer
  isFixedLayout: boolean
  lastLocation: Place | null
  history: EventTarget & { back: () => void; readonly canGoBack: boolean; clear: () => void }
  open(book: Book): Promise<void>
  close(): void
  init(o: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>
  goTo(target: string | number): Promise<unknown>
  /** which chapter a place is in, and what finds it there (undefined: nowhere in this book) */
  resolveNavigation(target: string | number): { index: number; anchor?: (doc: Document) => Range | null } | undefined
  goToFraction(f: number): Promise<void>
  goLeft(): Promise<void>
  goRight(): Promise<void>
  next(): Promise<void>
  prev(): Promise<void>
  search(o: { query: string; drawOptions?: { color: string } }): AsyncGenerator<SearchStep>
  clearSearch(): void
  /** the place of a range in a chapter */
  getCFI(index: number, range: Range): string
  getProgressOf(index: number, range: Range): { tocItem?: TocItem | null }
  /** draws it when its chapter is loaded (by the 'draw-annotation' event) */
  addAnnotation(a: { value: string }): Promise<unknown>
  deleteAnnotation(a: { value: string }): Promise<unknown>
}
export function makeBook(file: File): Promise<Book>
