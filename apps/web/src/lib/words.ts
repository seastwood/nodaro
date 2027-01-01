import type * as Y from 'yjs'
import type { CardSource, Flashcard } from '@nodaro/core'
import { addWord, changeCard, readWordBack, wordBack } from '@nodaro/core/words'
import { api } from './api'
import { isEncryptedNote } from './bookText'
import { waitJob } from './jobs'
import { showMarks, tellWords } from './marksPage'
import { isSyncConfigured } from './settings'
import { openNote } from './studyCards'
import { showActionToast, showToast } from './toast'
import { bareWord } from './wordText'
import { unlockedFolders } from './workspace'

/**
 * Words to remember (core: words.ts)
 * ==========================================
 *
 * *Save word* in a note or a book puts the word in that note's deck of words, with the sentence it's in, and
 * your AI says what it means there. Without an AI (or in an encrypted folder) you write the meaning yourself.
 */
const MAX_WORD = 100

/** Why your AI can't say what this note's words mean; null when it can. */
export const whyNoMeanings = (noteId: string): string | null => (isEncryptedNote(noteId) ? 'encrypted' : isSyncConfigured() ? null : 'no server')

/** Save a word, say so, and have its meaning looked up. */
export function saveWord(doc: Y.Doc, noteId: string, picked: { text: string; sentence: string; src: CardSource }) {
  const word = bareWord(picked.text)
  if (!word) return showToast('Select a word first')
  if (word.length > MAX_WORD) return showToast('That’s long for a word: highlight it, or make a flash card of it')
  const { deckId, card, added } = addWord(doc, word, picked.sentence === word ? '' : picked.sentence, picked.src)
  if (added) tellWords(noteId)
  const { meaning } = readWordBack(card.back)
  const show = () => showMarks('words')
  if (!added) showActionToast(meaning ? `“${word}” is in your words: ${meaning}` : `“${word}” is in your words already`, 'Your words', show)
  else showActionToast(`Saved “${word}” to your words`, 'Your words', show)
  if (meaning || whyNoMeanings(noteId)) return
  const asked = Date.now()
  void lookUpWords(noteId, [{ deckId, card }]).then(
    // (a slow answer isn't what you're reading about any more)
    (found) => found[0] && Date.now() - asked < 30_000 && showActionToast(`${word}: ${found[0]}`, 'Your words', show),
    // (the page has a button to try again)
    () => undefined,
  )
}

/** Have your AI say what these words of a note mean, and put it on their cards. Returns the meanings, by place. */
export async function lookUpWords(noteId: string, words: { deckId: string; card: Flashcard }[]): Promise<Record<number, string>> {
  const { jobId } = await api<{ jobId: string }>('POST', '/api/ai/words', {
    noteId,
    words: words.map(({ card }) => ({ word: card.front, sentence: readWordBack(card.back).sentence })),
    unlocked: [...unlockedFolders.get().ids],
  })
  const { result } = await waitJob(jobId)
  const meanings = (result?.meanings ?? {}) as Record<number, string>
  const by = typeof result?.by === 'string' ? result.by : undefined
  const { handle, close } = await openNote(noteId)
  try {
    words.forEach(({ deckId, card }, i) => {
      if (meanings[i]) changeCard(handle.doc, deckId, card.id, (c) => (readWordBack(c.back).meaning ? c : { ...c, back: wordBack(meanings[i], readWordBack(c.back).sentence), ...(by ? { by } : {}) }))
    })
  } finally {
    close()
  }
  tellWords(noteId)
  return meanings
}

/** Change a saved word's meaning, or take the word out (null). */
export async function changeWord(noteId: string, deckId: string, cardId: string, meaning: string | null): Promise<void> {
  const { handle, close } = await openNote(noteId)
  try {
    const there = changeCard(handle.doc, deckId, cardId, (c) => {
      if (meaning === null) return null
      const { by: _by, ...rest } = c
      return { ...rest, back: wordBack(meaning, readWordBack(c.back).sentence) }
    })
    if (!there && meaning !== null) throw new Error('that word isn’t in its note any more')
  } finally {
    close()
  }
}
