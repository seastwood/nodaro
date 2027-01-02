import { decideIdea, ideaText, readIdea, replacesWords } from '../lib/skillIdeas'
import { onTap } from './noteButton'

/** Under a 🧩 line: read the skill an AI suggests, and add it or not. The server then changes the line, and this goes. */
export function skillIdeaBox(id: string, decided?: () => void): HTMLElement {
  const box = document.createElement('div')
  box.className = 'ai-skill-idea'
  box.contentEditable = 'false'
  const row = document.createElement('div')
  row.className = 'ai-skill-idea-row'
  const said = document.createElement('p')
  said.setAttribute('role', 'status')
  const text = document.createElement('div')
  text.hidden = true
  let busy = false
  const button = (label: string, act: () => Promise<void>) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.textContent = label
    onTap(b, () => {
      if (busy) return
      busy = true
      said.textContent = ''
      box.classList.add('busy')
      void act()
        .catch((e: Error) => void (said.textContent = e.message))
        .finally(() => {
          busy = false
          box.classList.remove('busy')
        })
    })
    row.append(b)
    return b
  }
  const decide = (add: boolean) => async () => {
    await decideIdea(id, add)
    row.remove()
    text.remove()
    said.textContent = add ? 'Added.' : 'Not added.'
    decided?.()
  }
  const read = button('Read it', async () => {
    if (!text.childElementCount) {
      const idea = await readIdea(id)
      const pre = document.createElement('pre')
      pre.tabIndex = 0
      pre.setAttribute('aria-label', `What ${idea.name} says`)
      pre.textContent = ideaText(idea)
      text.append(pre)
      if (idea.replaces) {
        const p = document.createElement('p')
        p.textContent = replacesWords(idea)
        text.append(p)
      }
    }
    text.hidden = !text.hidden
    read.textContent = text.hidden ? 'Read it' : 'Close'
    read.setAttribute('aria-expanded', String(!text.hidden))
  })
  read.setAttribute('aria-expanded', 'false')
  button('Add', decide(true)).className = 'primary'
  button('No thanks', decide(false))
  box.append(row, said, text)
  return box
}
