import { Extension } from '@tiptap/core'
import type { Editor } from '@tiptap/react'
import { Color, TextStyle } from '@tiptap/extension-text-style'
import Highlight from '@tiptap/extension-highlight'
import { safeLocalGet, safeLocalSet } from '../lib/store'

/**
 * Text colours and highlighter colours. They're kept in the note as the theme's colours
 * (var(--hl-yellow) …), so each looks right in light and dark mode.
 */
export const TEXT_COLORS = [
  { key: 'red', label: 'Red' },
  { key: 'orange', label: 'Orange' },
  { key: 'green', label: 'Green' },
  { key: 'blue', label: 'Blue' },
  { key: 'purple', label: 'Purple' },
  { key: 'gray', label: 'Gray' },
] as const
export const HIGHLIGHTS = [
  { key: 'yellow', label: 'Yellow' },
  { key: 'green', label: 'Green' },
  { key: 'blue', label: 'Blue' },
  { key: 'pink', label: 'Pink' },
  { key: 'orange', label: 'Orange' },
  { key: 'purple', label: 'Purple' },
] as const

export const textColor = (key: string) => `var(--tc-${key})`
export const highlightColor = (key: string) => `var(--hl-${key})`

const LAST = 'nodaro.highlighter'
/** the highlighter's colour: the one used last */
export const lastHighlight = () => safeLocalGet<string>(LAST, 'yellow')

/** Highlight the selection with the highlighter (or take it off, if it's already highlighted). */
export function highlight(editor: Editor, key = lastHighlight()) {
  if (key !== lastHighlight()) safeLocalSet(LAST, key)
  const color = highlightColor(key)
  if (editor.isActive('highlight', { color })) return editor.chain().focus().unsetHighlight().run()
  return editor.chain().focus().setHighlight({ color }).run()
}

export function setTextColor(editor: Editor, key: string | null) {
  if (!key) return editor.chain().focus().unsetColor().removeEmptyTextStyle().run()
  return editor.chain().focus().setColor(textColor(key)).run()
}

/** a colour picked in Nodaro (var(--tc-…), var(--hl-…)): already made for each theme */
const themed = (c: unknown) => typeof c === 'string' && c.trim().startsWith('var(')
/** safe to put in a style attribute */
const plain = (c: unknown): c is string => typeof c === 'string' && c.length > 0 && c.length < 64 && !/[;{}<>"]/.test(c)

/**
 * Colours from pasted or imported text (white text from a dark page, a black
 * highlight…) are fixed values that can vanish on the other theme. They're
 * still saved as they came, but shown with their lightness kept in a range
 * that reads on the current background (see .tc-fixed / .hl-fixed in
 * theme.css). The inline colour stays too, as the fallback and so copy and
 * paste keep it.
 */
const ReadableColor = Color.extend({
  addGlobalAttributes() {
    const base = this.parent?.() ?? []
    return base.map((g) => ({
      ...g,
      attributes: {
        ...g.attributes,
        color: {
          ...g.attributes.color,
          renderHTML: (attrs: Record<string, unknown>) => {
            const c = attrs.color
            if (!plain(c)) return {}
            if (themed(c)) return { style: `color: ${c}` }
            return { class: 'tc-fixed', style: `color: ${c}; --fixed-color: ${c}` }
          },
        },
      },
    }))
  },
})

const ReadableHighlight = Highlight.extend({
  addAttributes() {
    const base: Record<string, any> = this.parent?.() ?? {}
    if (!base.color) return base
    return {
      ...base,
      color: {
        ...base.color,
        renderHTML: (attrs: Record<string, unknown>) => {
          const c = attrs.color
          if (!plain(c)) return {}
          const style = `background-color: ${c}; color: inherit`
          if (themed(c)) return { 'data-color': c, style }
          return { 'data-color': c, class: 'hl-fixed', style: `${style}; --fixed-color: ${c}` }
        },
      },
    }
  },
})

/** The colour marks for the editor. */
export const ColorMarks = Extension.create({
  name: 'colorMarks',
  addExtensions: () => [TextStyle, ReadableColor, ReadableHighlight.configure({ multicolor: true })],
})
