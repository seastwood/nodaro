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
    /* not allowed here, or the Paste bubble was dismissed */
  }
  // Some browsers give back nothing instead of refusing: offer a box to paste into then too
  if (!text) text = window.prompt('Paste into the terminal:') ?? null
  // t.paste: as a paste (bracketed when the program asks for it, line breaks as Enter), through onData
  if (text) t.paste(text)
  t.focus()
}

/**
 * Ctrl+V and Ctrl+Shift+V paste on Windows and Linux (as in VS Code's terminal and Windows Terminal), so the
 * key people reach for works. On a Mac, ⌘V already pastes and Ctrl+V stays a terminal key.
 */
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent)

export function pasteKeys(t: Terminal) {
  t.attachCustomKeyEventHandler((e) => {
    // false: xterm leaves it alone, so the browser pastes into xterm's text box (and xterm takes the paste)
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.code === 'KeyV' && !isMac) return false
    return true
  })
}
