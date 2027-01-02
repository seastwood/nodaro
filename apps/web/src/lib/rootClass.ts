import { useLayoutEffect } from 'react'

const held = new Map<string, number>()

/**
 * A class on the page's root while something that calls this is shown (and `on`), for styles elsewhere on the
 * page to follow. Used instead of `:root:has(…)`, which has the whole page restyled as you type.
 */
export function useRootClass(name: string, on = true) {
  useLayoutEffect(() => {
    if (!on) return
    held.set(name, (held.get(name) ?? 0) + 1)
    document.documentElement.classList.add(name)
    return () => {
      held.set(name, held.get(name)! - 1)
      if (!held.get(name)) document.documentElement.classList.remove(name)
    }
  }, [name, on])
}

/** The same, as a part of what it stands for: put inside it. */
export function RootClass({ name }: { name: string }) {
  useRootClass(name)
  return null
}
