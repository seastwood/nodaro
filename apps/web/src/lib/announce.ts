/**
 * What changes on the screen, said aloud by a screen reader (VoiceOver, NVDA, TalkBack…): a message, a
 * flash card turned over, the place in a book. One spot that's always in the page and never seen: a
 * screen reader only speaks what changes in something that was there before.
 */
let spot: HTMLElement | null = null
let waiting: string[] = []
let timer: ReturnType<typeof setTimeout> | undefined

/** Put it in the page. Returns how to take it out. */
export function startAnnouncer(): () => void {
  spot = document.createElement('div')
  spot.className = 'said-aloud'
  spot.setAttribute('role', 'status')
  spot.setAttribute('aria-live', 'polite')
  spot.setAttribute('aria-atomic', 'true')
  document.body.append(spot)
  return () => {
    clearTimeout(timer)
    timer = undefined
    waiting = []
    spot?.remove()
    spot = null
  }
}

/** Say this. Things said in the same moment are said together; `instead`: only the last of them (each word a held key passes). */
export function announce(text: string, instead = false) {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!spot || !t) return
  if (instead) waiting = [t]
  else if (!waiting.includes(t)) waiting.push(t)
  // (emptied first: the same words again are news too)
  spot.textContent = ''
  timer ??= setTimeout(() => {
    timer = undefined
    if (spot) spot.textContent = waiting.map((w) => (/[.!?…:]$/.test(w) ? w : `${w}.`)).join(' ')
    waiting = []
  }, 60)
}
