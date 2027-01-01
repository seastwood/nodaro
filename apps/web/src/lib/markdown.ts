import { marked } from 'marked'
import { boxTokens } from '@nodaro/core'

/**
 * Strikethrough only between double tildes (~~gone~~): a single one is "about"
 * – "(~58 mm) and height 4½ in (~114 mm)" isn't crossed out.
 */
marked.use({
  tokenizer: {
    del(src: string) {
      const m = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~(?!~)/.exec(src)
      if (!m) return undefined
      return { type: 'del', raw: m[0], text: m[1], tokens: this.lexer.inlineTokens(m[1]) }
    },
  },
  renderer: {
    // a coloured box ("> [!WARNING]"): its first line stays in the text, hidden (styles/boxes.css), as a note keeps it
    blockquote({ tokens }) {
      const b = boxTokens(tokens)
      if (!b) return false
      const [line, ...rest] = b.tokens
      const html = this.parser.parseInline((line as { tokens?: typeof tokens }).tokens ?? [])
      return `<blockquote class="note-box box-${b.box.kind}">\n<p class="box-head" data-label="${b.box.label}${html.length > b.box.length ? ':' : ''}"><span class="box-mark">${html.slice(0, b.box.length)}</span>${html.slice(b.box.length)}</p>\n${this.parser.parse(rest)}</blockquote>\n`
    },
  },
})

export { marked }
