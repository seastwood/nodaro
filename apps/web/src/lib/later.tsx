import { Suspense, lazy, useState, type ComponentType } from 'react'
import { ErrorBoundary } from '../components/ErrorBoundary'

/** the ones to fetch once the app has started */
const waiting: (() => Promise<unknown>)[] = []
let started = false

const fetchQuietly = (load: () => Promise<unknown>) => void load().catch(() => {}) // (offline: tried again when it's shown)

/**
 * A component whose code isn't part of the start, but is fetched right after it, so it's there by the
 * time it's wanted. Unlike a plain lazy(), one that has arrived shows in the same tap that asks for it:
 * iOS only brings up the keyboard for a text box focused within the tap.
 */
export function later<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let ready: ComponentType<P> | null = null
  const get = () => load().then((c) => (ready = c))
  const attempt = (): ComponentType<P> =>
    lazy(() =>
      get().then(
        (c) => ({ default: c }),
        (e) => {
          // lazy() remembers a failure for good: the next showing gets a new one, which fetches again
          Lazy = attempt()
          throw e
        },
      ),
    ) as unknown as ComponentType<P>
  let Lazy = attempt()
  if (started) fetchQuietly(get)
  else waiting.push(get)
  function Pick(props: P) {
    // chosen once: changing it while it's on screen would start it afresh
    const [Shown] = useState<ComponentType<P>>(() => ready ?? Lazy)
    return (
      <Suspense fallback={null}>
        <Shown {...props} />
      </Suspense>
    )
  }
  // (one that can't be fetched says so in its place, with Try again, and leaves the rest of the app alone)
  return function Later(props: P) {
    return (
      <ErrorBoundary inline>
        <Pick {...props} />
      </ErrorBoundary>
    )
  }
}

/** Fetches what `later` put off. Call it when the first screen is up. */
export function loadLater() {
  started = true
  for (const load of waiting.splice(0)) fetchQuietly(load)
}
