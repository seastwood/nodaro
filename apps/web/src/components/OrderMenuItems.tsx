import { ArrowDown, ArrowUp, BookOpenText, Clapperboard, Presentation } from 'lucide-react'
import { countingOf, encryptedFolderOf, stepInOrder, videoOf, type FolderData } from '@nodaro/core'
import { announce } from '../lib/announce'
import { useFolderAccess } from '../lib/folderLock'
import { openReading, switchOrdered, useOrderedBy } from '../lib/readOrder'
import { useFeature } from '../lib/features'
import { openPresent } from '../lib/present'
import { openVideo, switchVideo } from '../lib/videos'
import { openCount } from '../lib/wordCount'
import { getWorkspace, workspaceDoc } from '../lib/workspace'

/** In a folder's (or binder's) ⋯ menu: read it as one page, when it's read in order, and the switch for that. */
export function OrderMenuItems({ folder: f, onDone }: { folder: FolderData; onDone: () => void }) {
  const root = useOrderedBy(f.id)
  const access = useFolderAccess()
  const videos = useFeature('video')
  if (access.lockedFolder(f.id)) return null
  const video = videos && Boolean(videoOf(f))
  // (part of a bigger one: the switch is on that folder)
  const part = root && root.id !== f.id
  return (
    <>
      {root && (
        <button onClick={() => (onDone(), openReading(f.id))} title="Its notes one after the other, on one page">
          <BookOpenText size={14} /> Read as one page
        </button>
      )}
      {root && (
        <button onClick={() => (onDone(), openPresent('folder', f.id))} title="Its notes as slides, one after the other, over the whole screen">
          <Presentation size={14} /> Present
        </button>
      )}
      {video && (
        <button onClick={() => (onDone(), openVideo(f.id))} title="Make each note’s scene, then join them">
          <Clapperboard size={14} /> Scenes and video
        </button>
      )}
      {!part && (
        <button
          className={root ? 'checked' : ''}
          title="For a book, a song, a course or a script in parts: its notes are numbered, dragged into order, and read or exported as one"
          onClick={() => (onDone(), switchOrdered(f.id, !root))}
        >
          Read in order
        </button>
      )}
      {root && !part && (
        <button className={countingOf(f) ? 'checked' : ''} title="How many words its notes have together, with a goal if you like" onClick={() => (onDone(), openCount({ kind: 'folder', id: f.id }))}>
          Word count…
        </button>
      )}
      {root && !part && videos && !encryptedFolderOf({ folderId: f.id }, getWorkspace().folders) && (
        <button className={video ? 'checked' : ''} title="Each note becomes a scene of a video, made by an AI you pay for" onClick={() => (onDone(), switchVideo(f.id, !video))}>
          Make a video
        </button>
      )}
    </>
  )
}

/** Move up / Move down, for a note or a folder in a list that's in the order things were put in. `among`: that list, as shown. */
export function StepItems({ kind, id, among, onDone }: { kind: 'notes' | 'folders'; id: string; among: string[]; onDone: () => void }) {
  const at = among.indexOf(id)
  const step = (by: -1 | 1) => () => {
    onDone()
    if (stepInOrder(workspaceDoc, kind, id, by, among)) announce(`Moved ${by === 1 ? 'down' : 'up'}: ${at + 1 + by} of ${among.length}`)
  }
  return (
    <>
      <button disabled={at <= 0} onClick={step(-1)}>
        <ArrowUp size={16} /> Move up
      </button>
      <button disabled={at >= among.length - 1} onClick={step(1)}>
        <ArrowDown size={16} /> Move down
      </button>
    </>
  )
}
