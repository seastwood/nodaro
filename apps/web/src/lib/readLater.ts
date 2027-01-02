import { api } from './api'

/** Keep a web page for the next newspaper (the server's newspaper.ts): what to tell the user. */
export async function addToNewspaper(url: string, title = ''): Promise<string> {
  const paper = await api<{ name: string; enabled: boolean }>('POST', '/api/newspaper/pages', { url, title })
  return `It’ll be in the next “${paper.name}”.${paper.enabled ? '' : ' Make one in Settings › Sharing & backups › Newspaper.'}`
}

/** Shared links for the newspaper: false when there are none, or the server won't take them (a note is made instead). Throws when it can't be reached: try again later. */
export async function shareToNewspaper(items: { kind: string; url?: string; text?: string }[], title = ''): Promise<string | false> {
  const shared = items.flatMap((i) => (i.kind === 'url' && i.url ? [i.url] : []))
  const urls = shared.length ? shared : items.flatMap((i) => (i.kind === 'text' ? (i.text?.match(/https?:\/\/\S+/g) ?? []) : []))
  if (!urls.length) return false
  let said = ''
  try {
    // (the title is of one page)
    for (const url of urls) said = await addToNewspaper(url, urls.length === 1 ? title.split('\n')[0] : '')
  } catch (e) {
    if (e instanceof TypeError || /^Server error 5/.test((e as Error).message)) throw e
    return false
  }
  return said
}
