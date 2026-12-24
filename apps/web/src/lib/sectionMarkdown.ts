/** Headings one or more levels down, so they sit under the note's own title (not in code). */
export function lowerHeadings(md: string, by: number): string {
  let fence = ''
  return md
    .split('\n')
    .map((line) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
      if (f && (!fence || f.startsWith(fence))) fence = fence ? '' : f
      return fence || f ? line : line.replace(/^#{1,6}(?= )/, (h) => '#'.repeat(Math.min(6, h.length + by)))
    })
    .join('\n')
}

/** One note's Markdown as a section: its first line (its title) becomes the heading. */
export function sectionMarkdown(md: string, titled: boolean, fallbackTitle: string, level: number): string {
  let title = fallbackTitle
  let rest = md.trim()
  if (titled) {
    const end = rest.indexOf('\n\n')
    const first = end < 0 ? rest : rest.slice(0, end)
    rest = end < 0 ? '' : rest.slice(end).trim()
    title = first.replace(/\s*\n\s*/g, ' ').replace(/^#{1,6} /, '')
  }
  return `${'#'.repeat(Math.min(6, level))} ${title.trim()}\n\n${lowerHeadings(rest, level)}`.trim()
}
