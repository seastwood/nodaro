import { ArrowDown, ArrowUp, Plus, SearchCheck, X } from 'lucide-react'
import { folderPaths } from '@nodaro/core'
import { FolderGlyph } from '../lib/folderLook'
import { useMedia } from '../lib/media'
import { MAX_IN_BAR, PLACES, USUAL, placeFolder, placeSearch, resetPhonePlaces, usePhonePlaces, type PlaceId } from '../lib/phonePlaces'

/** Settings › General › Bottom bar: which places a phone's bar has, and their order (lib/phonePlaces). */
export function BottomBarSection() {
  const phone = useMedia('(max-width: 699px)')
  const { places, usual, isThere, folders, searches, setPlaces } = usePhonePlaces()
  if (!phone)
    return (
      <section>
        <h3>Bottom bar</h3>
        <p className="hint">On a phone, Nodaro has a bar along the bottom. To choose what’s in it, open this page on the phone.</p>
      </section>
    )
  const paths = folderPaths(folders)
  const full = places.length >= MAX_IN_BAR
  const look = (id: PlaceId) => {
    const folder = folders.find((f) => f.id === placeFolder(id))
    if (folder) return { icon: <FolderGlyph folder={folder} size={18} />, label: folder.name }
    const search = searches.find((s) => s.id === placeSearch(id))
    if (search) return { icon: <SearchCheck size={18} />, label: search.query }
    const p = PLACES.find((x) => x.id === id) ?? PLACES[0]
    return { icon: <p.icon size={18} />, label: p.label }
  }
  const move = (at: number, by: 1 | -1) => {
    const next = [...places]
    ;[next[at], next[at + by]] = [next[at + by], next[at]]
    setPlaces(next)
  }
  const add = (id: PlaceId) => setPlaces([...places, id])
  const more = PLACES.filter((p) => isThere(p.id) && !places.includes(p.id))
  const moreFolders = [...paths]
    .filter(([id]) => !places.includes(`folder:${id}`))
    .map(([id, path]) => ({ id, name: path.join(' › ') }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const moreSearches = searches.filter((s) => !places.includes(`search:${s.id}`))
  const usualNow = usual || places.join() === USUAL.filter(isThere).join()
  return (
    <section className="bar-section">
      <h3>Bottom bar</h3>
      <p className="hint">
        Choose what’s in the bar along the bottom of this phone, up to {MAX_IN_BAR}. What you take out is still in the folders list. Without Chats or Workspace in the bar, swiping
        in from the right edge no longer opens them. Holding a finger on the bar opens this page.
      </p>
      <ol className="bar-places" aria-label="In the bar">
        {places.map((id, i) => {
          const { icon, label } = look(id)
          return (
            <li key={id}>
              {icon}
              <span className="bar-place-name">{label}</span>
              <button className="icon" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${label} earlier`}>
                <ArrowUp size={18} />
              </button>
              <button className="icon" disabled={i === places.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${label} later`}>
                <ArrowDown size={18} />
              </button>
              {id === 'notes' ? (
                <span className="bar-place-stays">Stays</span>
              ) : (
                <button className="icon" onClick={() => setPlaces(places.filter((x) => x !== id))} aria-label={`Take ${label} out of the bar`}>
                  <X size={18} />
                </button>
              )}
            </li>
          )
        })}
      </ol>
      <h4>Add to the bar</h4>
      {full && <p className="hint">The bar is full: take something out first.</p>}
      <div className="bar-more">
        {more.map((p) => (
          <button key={p.id} disabled={full} onClick={() => add(p.id)}>
            <Plus size={14} aria-hidden /> <p.icon size={16} aria-hidden /> {p.label}
          </button>
        ))}
      </div>
      {moreFolders.length > 0 && (
        <label>
          A folder
          <select value="" disabled={full} onChange={(e) => e.target.value && add(`folder:${e.target.value}`)}>
            <option value="">Choose a folder…</option>
            {moreFolders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {moreSearches.length > 0 && (
        <label>
          A saved search
          <select value="" disabled={full} onChange={(e) => e.target.value && add(`search:${e.target.value}`)}>
            <option value="">Choose a saved search…</option>
            {moreSearches.map((s) => (
              <option key={s.id} value={s.id}>
                {s.query}
              </option>
            ))}
          </select>
        </label>
      )}
      {!usualNow && (
        <div className="help-buttons">
          <button onClick={resetPhonePlaces}>Back to the usual bar</button>
        </div>
      )}
    </section>
  )
}
