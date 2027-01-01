import { itemFlashPlugin } from './itemFlash'
import { TaskItem } from '@tiptap/extension-task-item'
import { BOARD_ATTR, START_ATTR } from '@nodaro/core'
import { itemFoldPlugin } from './itemFold'
import { ATTR_NAMES } from './aiShared'
import { pillPlugin } from './aiPills'
import { questionsPlugin } from './aiQuestions'
import { repliesPlugin, putAwayLinePlugin } from './aiReplies'

/**
 * To-dos for AI (see core/aiTasks.ts)
 * ===================================
 *
 * A to-do item marked *Ready for AI* can be claimed by an AI app connected
 * over MCP – or, marked for *your AI* (aiFor), is done by the AI on your own
 * server (server/yourAi.ts). Its state is kept on the item; here it shows as a small pill at
 * the end of the item's line – Ready for AI, Claude Code working, Done by…,
 * a question – and the pill's menu takes it back or makes it ready again.
 */

/** To-do items with the AI task attributes (not copied with the item: a copy is a new to-do). */
export const AiTaskItem = TaskItem.extend({
  addAttributes() {
    const extra: Record<string, { default: null; rendered: false; keepOnSplit: false }> = {}
    for (const a of ATTR_NAMES) extra[a] = { default: null, rendered: false, keepOnSplit: false }
    // a long item folded to its first lines (itemFold.ts)
    extra.folded = { default: null, rendered: false, keepOnSplit: false }
    // its column on the board, when that's Doing or Waiting (core/board.ts)
    extra[BOARD_ATTR] = { default: null, rendered: false, keepOnSplit: false }
    // the day it starts on the timeline (core/timeline.ts)
    extra[START_ATTR] = { default: null, rendered: false, keepOnSplit: false }
    return { ...this.parent?.(), ...extra }
  },
  addProseMirrorPlugins() {
    return [...(this.parent?.() ?? []), pillPlugin(), repliesPlugin(), questionsPlugin(), putAwayLinePlugin(), itemFlashPlugin(), itemFoldPlugin(() => this.editor.options.editable !== false)]
  },
})

// the rest of AI to-dos, in their own files: the pills and the box under them (aiPills), the replies and
// put-away lines (aiReplies), what the pill menu does to the item (aiActions) and the menu (AiPillMenu)
export { AiPillMenu } from './AiPillMenu'
export { canHandToAi, handAllToAi, handToAi, startNow } from './aiActions'
export type { ChatSend } from './aiPills'
