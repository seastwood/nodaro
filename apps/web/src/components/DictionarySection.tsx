import { useEffect, useState } from 'react'
import { api } from '../lib/api'
import { apiUrl, authHeaders } from '../lib/settings'

type List = { id: string; name: string }[]
async function upload(files: File[]) {
  const find = (pattern: RegExp) => files.filter(f => pattern.test(f.name))
  const [info] = find(/\.ifo$/i)
  const [index] = find(/\.idx(\.gz)?$/i)
  const [data] = find(/\.dict(\.dz)?$/i)
  if (files.length !== 3 || !info || !index || !data) throw new Error('Choose all three files together.')
  const header = new DataView(new ArrayBuffer(8))
  header.setUint32(0, info.size)
  header.setUint32(4, index.size)
  const res = await fetch(apiUrl('/api/dictionaries'), {
    method: 'POST', headers: authHeaders(), body: new Blob([header, info, index, data], { type: 'application/octet-stream' }),
  })
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? 'Could not add this dictionary.')
  return res.json() as Promise<List>
}

export default function DictionarySection() {
  const [list, setList] = useState<List>([])
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const run = (request: Promise<List>) => {
    setBusy(true)
    setError('')
    void request.then(setList, e => setError(e instanceof TypeError ? 'Can’t reach your server.' : e.message)).finally(() => setBusy(false))
  }
  useEffect(() => { run(api('GET', '/api/dictionaries')) }, [])
  return <>
    <p className="hint">Select a word in a book and tap Look up. To add a StarDict dictionary to your server, choose its .ifo, .idx (or .idx.gz) and .dict (or .dict.dz) together. Up to 32 MB of index and 128 MB of text unpacked.</p>
    {list.map(d => <p key={d.id}>{d.name} <button type="button" disabled={busy} onClick={() => {
      if (confirm(`Remove “${d.name}” from your server?`)) run(api('DELETE', '/api/dictionaries/' + d.id))
    }}>Remove</button></p>)}
    <input type="file" multiple aria-label="Add StarDict dictionary" disabled={busy} onChange={e => {
      const files = Array.from(e.target.files ?? [])
      e.target.value = ''
      if (files.length) run(upload(files))
    }} />
    {busy && <p role="status">Working…</p>}
    {error && <p role="alert">{error}</p>}
  </>
}
