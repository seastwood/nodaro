import { ArrowDown, ArrowUp, Check } from 'lucide-react'
import type { SortMode } from '@nodaro/core'
import type { ListSort, LocalSort } from '../lib/listSort'

const SYNCED: SortMode[] = ['manual', 'title', 'created', 'updated']

export const SORT_LABELS: Record<ListSort, string> = {
  manual: 'Manual (drag to reorder)',
  title: 'Title',
  created: 'Date created',
  updated: 'Date edited',
  viewed: 'Last viewed',
  folder: 'Folder',
}

/** which way an order runs, in words */
export const sortDirection = (mode: ListSort, reverse: boolean) =>
  mode === 'manual' ? '' : mode === 'title' || mode === 'folder' ? (reverse ? 'Z to A' : 'A to Z') : reverse ? 'Oldest first' : 'Newest first'

/**
 * The "Sort by" choices in a menu. The chosen one shows which way it runs (an arrow:
 * down – newest first, A to Z; up – the other way); choosing it again turns it around.
 */
export function SortChoices<M extends ListSort = SortMode>({
  sort,
  reverse,
  onChange,
  manual = true,
  extra = [],
}: {
  sort: M
  reverse: boolean
  onChange: (sort: M, reverse: boolean) => void
  /** offer manual order (drag to reorder) */
  manual?: boolean
  /** orders only this list has (lib/listSort) */
  extra?: (M & LocalSort)[]
}) {
  return (
    <>
      {([...SYNCED, ...extra] as M[])
        .filter((m) => m !== 'manual' || manual)
        .map((m) => {
          const on = sort === m
          const turnable = m !== 'manual'
          return (
            <button
              key={m}
              className={on ? 'sort-on' : ''}
              onClick={() => onChange(m, on && turnable ? !reverse : false)}
              title={on && turnable ? `${sortDirection(m, reverse)} – choose again for ${sortDirection(m, !reverse).toLowerCase()}` : undefined}
              aria-pressed={on}
              // stays open: choosing it again turns the order around
              data-keep-open
            >
              {SORT_LABELS[m]}
              {on && (
                <span className="sort-dir">
                  {turnable && <small>{sortDirection(m, reverse)}</small>}
                  {!turnable ? <Check size={15} /> : reverse ? <ArrowUp size={15} /> : <ArrowDown size={15} />}
                </span>
              )}
            </button>
          )
        })}
    </>
  )
}
