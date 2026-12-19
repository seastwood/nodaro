/** a Markdown file, by its name or type (apart from markdownNotes, which brings in the editor's node types) */
export const isMarkdownFile = (name: string, mime = '') => /\.(md|markdown|mdown|mkd)$/i.test(name) || /^text\/(x-)?markdown$/.test(mime)
