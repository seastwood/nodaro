import { Book, FileText, type LucideProps } from 'lucide-react'
import { isBookFile, type NoteData } from '@nodaro/core'

type Marks = Partial<Pick<NoteData, 'book' | 'file'>>

/** Is this note a book: one imported as a note, or a book file added as it is? */
export const isBook = (n: Marks | null | undefined) => Boolean(n && (n.book || (n.file && isBookFile(n.file.name, n.file.mime))))

/** The icon that stands for a note: a closed book for books (the open one means references), else a page. */
export const noteIcon = (n: Marks | null | undefined) => (isBook(n) ? Book : FileText)

/** A note's icon, wherever a note is listed or linked. */
export function NoteIcon({ note, ...rest }: { note: Marks | null | undefined } & Omit<LucideProps, 'ref'>) {
  const Icon = noteIcon(note)
  return <Icon {...rest} />
}
