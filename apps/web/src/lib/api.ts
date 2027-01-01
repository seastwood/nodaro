import { apiUrl, authHeaders, isSyncConfigured } from './settings'

/** Call the Nodaro server's JSON API; throws with the server's message. */
export async function api<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  if (!isSyncConfigured()) throw new Error('Connect a Nodaro server in Settings first.')
  const res = await fetch(apiUrl(path), {
    method,
    signal,
    headers: { ...authHeaders(), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `Server error ${res.status}`)
  return json as T
}
