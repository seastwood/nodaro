import { afterEach, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => vi.fn())
vi.mock('./api', () => ({ api }))
import { shareToNewspaper } from './readLater'

afterEach(() => api.mockReset())
const link = [{ kind: 'url', url: 'https://example.com/a' }]

it('saves a shared link, or one in shared text', async () => {
  api.mockResolvedValue({ name: 'Mine', enabled: true })
  expect(await shareToNewspaper(link, 'A story\nmore')).toContain('“Mine”')
  expect(api).toHaveBeenLastCalledWith('POST', '/api/newspaper/pages', { url: 'https://example.com/a', title: 'A story' })
  await shareToNewspaper([{ kind: 'text', text: 'Look: https://example.com/b' }])
  expect(api).toHaveBeenLastCalledWith('POST', '/api/newspaper/pages', { url: 'https://example.com/b', title: '' })
})

it('waits when the server can’t be reached, and gives up when it refuses', async () => {
  api.mockRejectedValue(new TypeError('Failed to fetch'))
  await expect(shareToNewspaper(link)).rejects.toThrow()
  api.mockRejectedValue(new Error('Server error 502'))
  await expect(shareToNewspaper(link)).rejects.toThrow()
  api.mockRejectedValue(new Error('That page is on your own network.'))
  expect(await shareToNewspaper(link)).toBe(false)
  expect(await shareToNewspaper([{ kind: 'text', text: 'no link' }])).toBe(false)
})
