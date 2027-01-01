import { Store } from './store'

/** The file open full screen (components/FileViewer.tsx, which loads when the first one is opened). */
export interface FileTarget {
  blob: Blob
  name: string
  mime: string
  kind: ViewKind
  attachmentId: string
  /** the note it's in, when text selected in it can become flash cards there */
  cardsIn?: string
  /** the note it's in, when that's open: text selected in a PDF can be quoted */
  noteId?: string
  /** a PDF: the page to open at */
  page?: number
}
/** More on how to open a file (lib/files.ts). `here`: in the iOS app too, where Quick Look shows files otherwise. */
export type OpenFileOptions = Pick<FileTarget, 'cardsIn' | 'noteId' | 'page'> & { here?: boolean }
export const fileViewer = new Store<{ target: FileTarget | null }>({ target: null })
export const closeFileViewer = () => fileViewer.set({ target: null })

/**
 * A link to a page of a PDF is kept as one to a place in a book is (the note link's `book` and `place`), and names
 * the file the same way (lib/books.ts: bookKey, from what's in it): an app from before this says the book isn't there, and keeps the link.
 */
export const pagePlace = (page: number) => `page:${page}`
export const pageOf = (place: string): number | null => Number(/^page:([1-9]\d{0,5})$/.exec(place)?.[1]) || null

/** How a file is shown in the app. `page`: a web page, never run as part of this app. */
export type ViewKind = 'pdf' | 'picture' | 'video' | 'audio' | 'page' | 'text'

const BY_NAME: [RegExp, ViewKind][] = [
  [/\.pdf$/i, 'pdf'],
  [/\.(html?|xhtml)$/i, 'page'],
  [/\.(png|jpe?g|gif|webp|avif|svg|bmp|heic|heif)$/i, 'picture'],
  [/\.(mp4|m4v|mov|webm)$/i, 'video'],
  [/\.(mp3|m4a|wav|ogg|oga|flac|aac)$/i, 'audio'],
  [/\.(txt|text|md|markdown|log|csv|tsv|json|xml|ya?ml|toml|ini|conf|cfg|sql|sh|py|[cm]?js|tsx?|jsx|css|java|kt|swift|c|h|cpp|hpp|cs|go|rs|rb|php|lua|srt|vtt|tex|rst|diff|patch)$/i, 'text'],
]

/** How the app can show a file, or null: another app has to (Word, a zip…). */
export function viewKind(name: string, mime: string): ViewKind | null {
  const m = mime.split(';')[0].trim().toLowerCase()
  // (the type isn't always known, or only roughly: its name says more)
  if (!m || m === 'application/octet-stream') return BY_NAME.find(([re]) => re.test(name))?.[1] ?? null
  if (m === 'application/pdf') return 'pdf'
  if (m === 'text/html' || m === 'application/xhtml+xml') return 'page'
  if (m.startsWith('image/')) return 'picture'
  if (m.startsWith('video/')) return 'video'
  if (m.startsWith('audio/')) return 'audio'
  if (m.startsWith('text/') || /^application\/(json|xml|yaml|x-yaml|javascript|x-sh|sql|toml)$/.test(m)) return 'text'
  return null
}
