import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { Folder, Search, X } from 'lucide-react'
import { setSearchFolders, toggleSearchFolder, useSearchScope } from '../lib/searchScope'
import { useWorkspace } from '../lib/workspace'
import { ErrorBoundary } from './ErrorBoundary'
import { later } from '../lib/later'

const SearchResults = later(() => import('./SearchResults').then((m) => m.SearchResults))
const SearchSuggestions = later(() => import('./SearchResults').then((m) => m.SearchSuggestions))

export interface PhoneSearchHandle {
  /** the cursor in the box (call it in the tap itself, or iOS won't show the keyboard) */
  focus: () => void
}

/**
 * Phones: the bar's Search tab is a screen of its own, over the folders or the list you were on
 * (which Cancel goes back to). Like the iPhone's own search: before you type, the notes opened last
 * as a card of tiles, then saved and recent searches; once you type, the results have the room. A result opens over it, and going back returns to it as it was left.
 */
export const PhoneSearch = forwardRef<
  PhoneSearchHandle,
  {
    query: string
    onQuery: (query: string) => void
    /** a note is on screen over it: kept (with its scroll) but out of sight */
    covered: boolean
    activeNoteId: string | null
    onOpen: (noteId: string, findText?: string) => void
    onCancel: () => void
  }
>(function PhoneSearch({ query, onQuery, covered, activeNoteId, onOpen, onCancel }, ref) {
  const ws = useWorkspace()
  const scope = useSearchScope()
  const scopeName = (id: string) => (id === 'none' ? 'Not in a folder' : (ws.folders.find((f) => f.id === id)?.name ?? 'Folder'))
  const label = scope.length === 1 ? `Search in ${scopeName(scope[0])}` : scope.length ? `Search in ${scope.length} folders` : 'Search or ask'
  const box = useRef<HTMLTextAreaElement>(null)
  useImperativeHandle(ref, () => ({
    focus: () => {
      box.current?.focus({ preventScroll: true })
      box.current?.select()
    },
  }))
  // the box grows with a long search (a question), up to a few lines
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [query])

  return (
    <div className={`phone-search${covered ? ' off' : ''}`} role="search" inert={covered || undefined}>
      <div className="search-wrap">
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault()
            box.current?.blur()
          }}
        >
          <Search size={16} />
          <textarea
            ref={box}
            rows={1}
            enterKeyHint="search"
            placeholder={label}
            aria-label={label}
            value={query}
            autoCapitalize="off"
            onChange={(e) => onQuery(e.target.value.replace(/\n/g, ' '))}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (query) onQuery('')
                else onCancel()
              }
              // Return searches (puts the keyboard away) instead of adding a line
              if (e.key === 'Enter') (e.preventDefault(), box.current?.blur())
            }}
          />
          {query && (
            <button type="button" className="search-commands" onClick={() => (onQuery(''), box.current?.focus())} aria-label="Clear search" title="Clear search">
              <X size={15} />
            </button>
          )}
        </form>
        <button className="text search-cancel" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {!query.trim() && scope.length > 0 && (
        <div className="search-chips search-scope">
          <span className="muted">Searching in</span>
          {scope.map((id) => (
            <span key={id} className="search-chip">
              <Folder size={12} /> {scopeName(id)}
              <button aria-label={`Stop searching only in ${scopeName(id)}`} onClick={() => toggleSearchFolder(id)}>
                <X size={12} />
              </button>
            </span>
          ))}
          <button className="text" onClick={() => setSearchFolders([])}>
            Everywhere
          </button>
        </div>
      )}
      {/* (scrolling the results puts the keyboard away, to see more of them) */}
      <div className="phone-search-body sidebar-results" onTouchMove={() => box.current?.blur()}>
        {query.trim() ? (
          <ErrorBoundary inline resetKey={query}>
            <SearchResults query={query} activeNoteId={activeNoteId} onOpen={onOpen} />
          </ErrorBoundary>
        ) : (
          <SearchSuggestions
            onOpenNote={(id) => onOpen(id, '')}
            onPick={(q, folders) => {
              if (folders) setSearchFolders(folders)
              onQuery(q)
            }}
          />
        )}
      </div>
    </div>
  )
})
