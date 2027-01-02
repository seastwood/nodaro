import type { Transaction } from '@tiptap/pm/state'
import { ReplaceStep } from '@tiptap/pm/transform'

/** Only a replacement inside one textblock. Splits, joins and changes to task attributes need a full redraw. */
export function inlineEdit(tr: Transaction) {
  const step = tr.steps[0]
  if (tr.steps.length !== 1 || !(step instanceof ReplaceStep) || step.slice.openStart || step.slice.openEnd) return null
  const at = tr.before.resolve(step.from)
  if (!at.parent.isTextblock || step.to > at.end()) return null
  return at
}
