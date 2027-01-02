import { useLayoutEffect, useRef, type Ref } from 'react'
import type { SlideHtml } from '../lib/printNote'
import type { Point } from '../lib/speaker'

/** One slide, with what's drawn on it and the red dot: on the screen, and small in the speaker's window. */
export function PresentSlide({ slide, ink, dot, tall, ref }: { slide: SlideHtml; ink: Point[][]; dot: Point | null; tall: boolean; ref?: Ref<HTMLDivElement> }) {
  const box = useRef<HTMLDivElement>(null)
  // a full slide gets smaller letters until it fits; one that's fuller still can be scrolled
  useLayoutEffect(() => {
    const el = box.current
    const page = el?.firstElementChild as HTMLElement | null
    if (!el || !page) return
    const fit = () => {
      let size = Math.max(20, Math.min(el.clientWidth / 26, el.clientHeight / 15))
      const least = Math.max(14, size * 0.45)
      page.style.fontSize = `${size}px`
      while (page.scrollHeight > el.clientHeight && size > least) page.style.fontSize = `${(size = Math.max(least, size * 0.93))}px`
      el.scrollTop = 0
    }
    fit()
    // (of the window it's in, which may be the speaker's)
    const watch = new (el.ownerDocument.defaultView ?? window).ResizeObserver(fit)
    watch.observe(el)
    return () => watch.disconnect()
  }, [slide.html, slide.layout, tall])

  return (
    <>
      <div ref={box} className={`present-slide${tall ? ' tall' : ''}`}>
        {/* (made by lib/printNote: everything from the note is escaped there) */}
        <div ref={ref} className={`rt-text present-page layout-${slide.layout}`} dangerouslySetInnerHTML={{ __html: slide.html }} />
      </div>
      {ink.length > 0 && (
        <svg className="present-ink" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden>
          {ink.map((l, i) => (
            <polyline key={i} points={(l.length > 1 ? l : [l[0], { x: l[0].x + 0.0005, y: l[0].y }]).map((p) => `${p.x},${p.y}`).join(' ')} />
          ))}
        </svg>
      )}
      {dot && <i className="present-dot" style={{ left: `${dot.x * 100}%`, top: `${dot.y * 100}%` }} aria-hidden />}
    </>
  )
}
