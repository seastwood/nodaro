import { useState } from 'react'
import { api } from '../lib/api'
import { canLookUp, lookUp } from '../lib/lookUp'

type Result = { name: string; meanings: string[] }

export function WordLookup({ word, translate, localOnly }: { localOnly: boolean; word: string; translate?: () => void }) {
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  const [results, setResults] = useState<Result[]>([])
  const offline = 'You’re offline. Connect to look this up.'
  const dictionary = async () => {
    setResults([])
    if (!navigator.onLine) return setMessage(offline)
    setMessage('Looking up…')
    try {
      const rows = await api<Result[]>('POST', '/api/dictionaries/lookup', { word })
      setResults(rows)
      setMessage(rows.length ? '' : 'No match. You can add dictionaries in Settings.')
    } catch (e) {
      setMessage(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Can’t reach your server.')
    }
  }
  const external = (url: string) => {
    if (!navigator.onLine) return setMessage(offline)
    window.open(url + encodeURIComponent(word), '_blank', 'noopener,noreferrer')
  }
  const lang = navigator.language.split('-')[0]
  return <>
    <button type="button" className="word" aria-expanded={open} onClick={() => setOpen(!open)}>Look up</button>
    {open && <div className="word-lookup">
      <strong dir="auto">{word}</strong>
      <div>
        {!localOnly && <button type="button" onClick={dictionary}>Server dictionary</button>}
        {canLookUp() && <button type="button" onClick={e => void lookUp(word, e.currentTarget.getBoundingClientRect()).catch(() => setMessage('Apple’s dictionary is unavailable.'))}>Apple dictionary</button>}
        {!localOnly && translate && <button type="button" onClick={() => navigator.onLine ? translate() : setMessage(offline)}>Translate with AI</button>}
      </div>
      {localOnly ? <p>This book is encrypted. Its words stay on your device, so online lookup is off.</p> : <>
        <small>Send these words to</small>
        <div>
          <button type="button" onClick={() => external(`https://${lang}.wikipedia.org/wiki/Special:Search?search=`)}>Wikipedia</button>
          <button type="button" onClick={() => external(`https://translate.google.com/?sl=auto&tl=${lang}&op=translate&text=`)}>Google Translate</button>
        </div>
      </>}
      <div role="status">{message || (!localOnly && !navigator.onLine && offline)}</div>
      {results.map(({ name, meanings }, i) => <div key={i}>
        <b>{name}</b>
        {meanings.map((meaning, j) => <p dir="auto" key={j}>{meaning}</p>)}
      </div>)}
    </div>}
  </>
}
