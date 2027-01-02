// Any other file in a note (PDF, documents…): open, share, copy (see nodes.tsx).
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { Suspense, lazy, useContext, useEffect, useState } from 'react'
import { BookOpen, Eye, FileText, Layers, Play, Quote, Share } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import * as Y from 'yjs'
import { isMarkdownFile, noteFromMarkdown } from '../lib/markdownNotes'
import { navigateToNote } from '../lib/jobs'
import { workspaceDoc } from '../lib/workspace'
import { attachmentBlob } from '../lib/attachments'
import { makeCards } from '../lib/cardMaker'
import { useFeature } from '../lib/features'
import { isBookFile } from '../lib/bookFile'
import { onPlaces, readPlaces, setOpenBook } from '../lib/books'
import { folderKeys } from '../lib/folderKeys'
import { NoteContext } from '../drawing/DrawingNode'
import { viewKind } from '../lib/fileViewer'
import { fileKind, formatSize, isVideoFile, native, openFile, shareFile } from '../lib/files'
import { BlockCopyButtons, useAttachmentUrl, useAttachmentText, tap } from './nodeCommon'
import { VideoPlayer } from './VideoPlayer'

const LessonBox = lazy(() => import('./LessonBox'))

// --- Generic file (PDF, documents, …) -----------------------------------------

/** A book's cover, title and how far you are, kept while the app is open. */
const bookCards = new Map<string, { title: string; author: string; cover: string | null; key: string }>()
folderKeys.subscribe(() => {
  // a folder was locked: nothing of its books stays
  for (const c of bookCards.values()) if (c.cover) URL.revokeObjectURL(c.cover)
  bookCards.clear()
})

function useBookCard(noteId: string | undefined, id: string, name: string, on: boolean) {
  const [card, setCard] = useState(() => bookCards.get(id) ?? null)
  const [at, setAt] = useState<number | null>(null)
  useEffect(() => {
    if (!on || !id || card) return
    let live = true
    void (async () => {
      const blob = await attachmentBlob(id)
      if (!blob) return
      const { bookInfo } = await import('../reader/openBook')
      const { bookKey } = await import('../lib/books')
      const key = await bookKey(blob)
      const info = await bookInfo(new File([blob], name, { type: blob.type })).catch(() => null)
      const c = { title: info?.title ?? '', author: info?.author ?? '', cover: info?.cover ? URL.createObjectURL(info.cover) : null, key }
      bookCards.set(id, c)
      if (live) setCard(c)
    })().catch(() => undefined)
    return () => {
      live = false
    }
  }, [on, id, name, card])
  const key = card?.key
  useEffect(() => {
    if (!key || !noteId) return
    let live = true
    const look = () => void readPlaces(noteId, key).then((p) => live && setAt(p[0]?.fraction ?? null))
    look()
    const stop = onPlaces(look)
    return () => {
      live = false
      stop()
    }
  }, [key, noteId])
  return { card, at }
}

function FileView({ node, editor, getPos, updateAttributes }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const { url, missing } = useAttachmentUrl(node.attrs.attachmentId)
  const text = useAttachmentText(node.attrs.attachmentId)
  const cardsOn = useFeature('flashcards')
  const [error, setError] = useState<string | null>(null)
  const name = (node.attrs.name as string) || 'Attachment'
  const mime = (node.attrs.mime as string) || ''
  const size = Number(node.attrs.size) || 0
  const run = (fn: () => Promise<unknown>) => () => {
    setError(null)
    fn().catch((e) => setError((e as Error).message))
  }
  const isBook = isBookFile(name, mime)
  const isVideo = isVideoFile(name, mime)
  const isPage = viewKind(name, mime) === 'page'
  const plays = isPage && node.attrs.play === true
  const open = (here: boolean) => run(() => openFile(node.attrs.attachmentId, name, mime, { noteId: ctx?.noteId, cardsIn: cardsOn && ctx && editor.isEditable ? ctx.noteId : undefined, here }))
  // (once the file is here: useAttachmentUrl keeps it on this device)
  const { card, at } = useBookCard(ctx?.noteId, node.attrs.attachmentId, name, isBook && Boolean(url))
  const Icon = isBook ? BookOpen : FileText
  return (
    <NodeViewWrapper className="file-block" data-drag-handle="">
      {url && isVideo && (
        <VideoPlayer url={url} name={name} fallback={<div className="file-meta">This browser can’t play this video. Open or save it to watch it.</div>} />
      )}
      {plays && (
        <Suspense fallback={null}>
          <LessonBox attachmentId={node.attrs.attachmentId} name={name} />
        </Suspense>
      )}
      <div className={`file-card${isBook ? ' book' : ''}${node.attrs.original ? ' original' : ''}`}>
        {card?.cover ? (
          <img className="book-cover" src={card.cover} alt="" draggable={false} />
        ) : (
          <div className="file-icon" aria-hidden="true">
            <Icon size={22} />
            <span>{fileKind(name, mime).slice(0, 4)}</span>
          </div>
        )}
        <div className="file-info">
          <div className="file-name">{card?.title || name}</div>
          {card?.author && <div className="file-meta">{card.author}</div>}
          <div className="file-meta">
            {[node.attrs.original ? 'Original file' : '', fileKind(name, mime), formatSize(size), !url && missing ? 'not downloaded yet' : '', text ? 'searchable' : ''].filter(Boolean).join(' · ')}
          </div>
          {at !== null && (
            <div className="book-progress" role="img" aria-label={`${Math.round(at * 100)}% read`}>
              <i style={{ width: `${at * 100}%` }} />
            </div>
          )}
        </div>
        <div className="file-actions">
          {isBook && ctx && (
            <button {...tap(() => setOpenBook(ctx.noteId, node.attrs.attachmentId))} title="Read it here">
              <BookOpen size={16} /> {at ? 'Continue reading' : 'Read'}
            </button>
          )}
          {isMarkdownFile(name, mime) && (
            <button
              {...tap(
                run(async () => {
                  const blob = await attachmentBlob(node.attrs.attachmentId)
                  if (!blob) throw new Error('This file hasn’t been downloaded to this device yet.')
                  const folderId = ctx ? (readNote(getNotes(workspaceDoc).get(ctx.noteId) ?? new Y.Map()).folderId ?? null) : null
                  navigateToNote(await noteFromMarkdown(await blob.text(), name, folderId))
                }),
              )}
              title="Make a note from this Markdown file (headings, lists and checklists become the real thing)"
            >
              <FileText size={16} /> Open as note
            </button>
          )}
          {isPage && editor.isEditable && (
            <button {...tap(() => updateAttributes({ play: !plays }))} title={plays ? 'Show only the file' : 'Play this page in the note, closed off from everything else'}>
              <Play size={16} /> {plays ? 'Show as file' : 'Play here'}
            </button>
          )}
          {!isBook && (
            <button {...tap(open(false))} title="Open">
              <Eye size={16} /> Open
            </button>
          )}
          {/* (Quick Look, which opens it there, can't give the words you select to a note) */}
          {native() && ctx && viewKind(name, mime) === 'pdf' && (
            <button {...tap(open(true))} title="Open it in Nodaro: select words to quote them in a note, with a link to their page">
              <Quote size={16} /> Quote
            </button>
          )}
          {!isBook && !isVideo && cardsOn && ctx && editor.isEditable && text?.trim() && (
            <button
              {...tap(() => makeCards({ noteId: ctx.noteId, text, src: { noteId: ctx.noteId, file: node.attrs.attachmentId, label: name }, title: name.replace(/\.[^.]+$/, '').slice(0, 80) || 'Flash cards', choose: true }))}
              title="Make flash cards from this file’s text"
            >
              <Layers size={16} /> Flash cards
            </button>
          )}
          <button {...tap(run(() => shareFile(node.attrs.attachmentId, name)))} title="Share or save a copy" aria-label="Share or save">
            <Share size={16} />
          </button>
          {editor.isEditable && ctx && <BlockCopyButtons editor={editor} getPos={getPos} doc={ctx.doc} what="file" />}
        </div>
      </div>
      {error && (
        <div className="drawing-error" role="alert">
          {error}
        </div>
      )}
    </NodeViewWrapper>
  )
}

export const FileNode = Node.create({
  name: 'file',
  group: 'block',
  atom: true,
  draggable: true,
  addAttributes() {
    return { attachmentId: { default: null }, name: { default: '' }, mime: { default: '' }, size: { default: 0 }, original: { default: false }, play: { default: false } }
  },
  parseHTML() {
    return [{ tag: 'div[data-file-id]', getAttrs: (el) => ({ attachmentId: (el as HTMLElement).dataset.fileId }) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-file-id': HTMLAttributes.attachmentId })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(FileView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button, video')),
    })
  },
})
