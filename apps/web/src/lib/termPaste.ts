import type { Terminal } from '@xterm/xterm'

/**
 * Pasting into a terminal (xterm). On a computer, ⌘V and right-click › Paste already reach xterm's hidden
 * text box. On a phone or iPad they can't: the text box is hidden, so a long press gives no Paste menu. The
 * key row's Paste button reads the clipboard instead. iOS shows its own small "Paste" bubble to allow it.
 * Where reading isn't allowed (or the bubble was dismissed), a box to paste into is offered instead.
 */
export async function pasteInto(t: Terminal): Promise<void> {
  let text: string | null = null
  try {
    text = await navigator.clipboard.readText()
  } catch {
    text = window.prompt('Paste into the terminal:') ?? null
  }
  // t.paste: as a paste (bracketed when the program asks for it, line breaks as Enter), through onData
  if (text) t.paste(text)
  t.focus()
}

/**
 * Ctrl+Shift+V pastes on Windows and Linux, as in other terminals. Plain Ctrl+V is kept for the terminal
 * (it's a key of its own there). On a Mac, ⌘V already pastes.
 */
export function pasteKeys(t: Terminal) {
  t.attachCustomKeyEventHandler((e) => {
    // false: xterm leaves it alone, so the browser pastes into xterm's text box (and xterm takes the paste)
    if (e.ctrlKey && e.shiftKey && !e.metaKey && !e.altKey && e.code === 'KeyV') return false
    return true
  })
}
