import { Suspense, lazy, useRef } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircleQuestion, X } from 'lucide-react'
import { useStore } from '../lib/store'
import { useMedia } from '../lib/media'
import { DOCK_MEDIA, askChat, closeAskChat, lastChatTarget, showAskChat } from '../lib/askChat'
import { ChatDock, useChatSlide } from './AskChatDock'

/**
 * Where the Ask chat is drawn (beside the note, over it on a phone, or a "Back to chat" pill), and
 * the right-edge swipe that brings it in. The chat itself (and the list of chats) loads only when
 * one is first opened, so it isn't part of the app's start.
 */
const AskChat = lazy(() => import('./AskChat').then((m) => ({ default: m.AskChat })))
const ChatBrowser = lazy(() => import('./ChatBrowser').then((m) => ({ default: m.ChatBrowser })))

export function AskChatHost({
  onOpen,
  onShowFolder,
  current,
  swipeOpens,
  swipeCloses,
  slot,
}: {
  onOpen: (noteId: string, find?: string) => void
  onShowFolder: (folderId: string) => void
  /** the note open now (a new chat can be about it, or its folder) */
  current: { noteId: string; title: string; folderId: string | null } | null
  /** the right-edge swipe opens the chat: a note is what's on screen (on a phone, its last tab, and the chat is next) */
  swipeOpens: boolean
  /** a swipe right on the chat puts it away (phones: not when it goes back to the workspace, placeSwipe.ts) */
  swipeCloses: boolean
  /** big screens: the chat is stacked in a column at the left (see lib/columns) – drawn in there */
  slot?: HTMLElement | null
}) {
  const target = useStore(askChat, (s) => s.target)
  const hidden = useStore(askChat, (s) => s.hidden)
  const browsing = useStore(askChat, (s) => s.browsing)
  const docked = useMedia(DOCK_MEDIA)
  const currentRef = useRef(current)
  currentRef.current = current
  const swipeOpensRef = useRef(swipeOpens)
  swipeOpensRef.current = swipeOpens
  const swipeClosesRef = useRef(swipeCloses)
  swipeClosesRef.current = swipeCloses
  // the swipe brings back the chat last open (the chat button, the one about the note on screen);
  // with none yet, one about the note
  useChatSlide(docked, () => {
    if (!swipeOpensRef.current) return null
    const c = currentRef.current
    return lastChatTarget() ?? (c ? { noteId: c.noteId, title: c.title } : null)
  }, () => swipeClosesRef.current)
  if (!target && !browsing) return null
  const inner = (
    <Suspense fallback={null}>
      {browsing || !target ? (
        <ChatBrowser docked={docked} current={current} />
      ) : (
        <AskChat target={target} docked={docked} current={current} onOpen={onOpen} onShowFolder={onShowFolder} />
      )}
    </Suspense>
  )
  if (docked && slot) return createPortal(<aside className="ask-dock stacked">{inner}</aside>, slot)
  if (docked) return <ChatDock>{inner}</ChatDock>
  if (hidden && target && !browsing)
    return createPortal(
      <div className="ask-chat-pill">
        <button className="ask-chat-pill-open" onClick={showAskChat}>
          <MessageCircleQuestion size={16} /> Back to chat
        </button>
        <button className="icon" aria-label="Close the chat" onClick={closeAskChat}>
          <X size={15} />
        </button>
      </div>,
      document.body,
    )
  return createPortal(inner, document.body)
}

