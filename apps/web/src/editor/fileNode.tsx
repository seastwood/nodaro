// Any other file in a note (PDF, documents…): open, share, copy (see nodes.tsx).
import { Node, mergeAttributes } from '@tiptap/core'
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react'
import { useContext, useState } from 'react'
import { Eye, FileText, Share } from 'lucide-react'
import { getNotes, readNote } from '@nodaro/core'
import * as Y from 'yjs'
import { isMarkdownFile, noteFromMarkdown } from '../lib/markdownNotes'
import { navigateToNote } from '../lib/jobs'
import { workspaceDoc } from '../lib/workspace'
import { attachmentBlob } from '../lib/attachments'
import { NoteContext } from '../drawing/DrawingNode'
import { fileKind, formatSize, openFile, shareFile } from '../lib/files'
import { BlockCopyButtons, useAttachmentUrl, useAttachmentText, tap } from './nodeCommon'

// --- Generic file (PDF, documents, …) -----------------------------------------

function FileView({ node, editor, getPos }: ReactNodeViewProps) {
  const ctx = useContext(NoteContext)
  const { url, missing } = useAttachmentUrl(node.attrs.attachmentId)
  const text = useAttachmentText(node.attrs.attachmentId)
  const [error, setError] = useState<string | null>(null)
  const name = (node.attrs.name as string) || 'Attachment'
  const mime = (node.attrs.mime as string) || ''
  const size = Number(node.attrs.size) || 0
  const run = (fn: () => Promise<unknown>) => () => {
    setError(null)
    fn().catch((e) => setError((e as Error).message))
  }
  return (
    <NodeViewWrapper className="file-block" data-drag-handle="">
      <div className="file-card">
        <div className="file-icon" aria-hidden="true">
          <FileText size={22} />
          <span>{fileKind(name, mime).slice(0, 4)}</span>
        </div>
        <div className="file-info">
          <div className="file-name">{name}</div>
          <div className="file-meta">
            {[fileKind(name, mime), formatSize(size), !url && missing ? 'not downloaded yet' : '', text ? 'searchable' : ''].filter(Boolean).join(' · ')}
          </div>
        </div>
        <div className="file-actions">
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
          <button {...tap(run(() => openFile(node.attrs.attachmentId, name, mime)))} title="Open">
            <Eye size={16} /> Open
          </button>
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
    return { attachmentId: { default: null }, name: { default: '' }, mime: { default: '' }, size: { default: 0 } }
  },
  parseHTML() {
    return [{ tag: 'div[data-file-id]', getAttrs: (el) => ({ attachmentId: (el as HTMLElement).dataset.fileId }) }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-file-id': HTMLAttributes.attachmentId })]
  },
  addNodeView() {
    return ReactNodeViewRenderer(FileView, {
      stopEvent: ({ event }) => event.target instanceof Element && Boolean(event.target.closest('button')),
    })
  },
})
