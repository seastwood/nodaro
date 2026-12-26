import { inOrder, pairPages } from './spreads.js'

const parseViewport = str => str
    ?.split(/[,;\s]/) // NOTE: technically, only the comma is valid
    ?.filter(x => x)
    ?.map(x => x.split('=').map(x => x.trim()))

const getViewport = (doc, viewport) => {
    // use `viewBox` for SVG
    if (doc.documentElement.localName === 'svg') {
        const [, , width, height] = doc.documentElement
            .getAttribute('viewBox')?.split(/\s/) ?? []
        return { width, height }
    }

    // get `viewport` `meta` element
    const meta = parseViewport(doc.querySelector('meta[name="viewport"]')
        ?.getAttribute('content'))
    if (meta) return Object.fromEntries(meta)

    // fallback to book's viewport
    if (typeof viewport === 'string') return parseViewport(viewport)
    if (viewport?.width && viewport.height) return viewport

    // if no viewport (possibly with image directly in spine), get image size
    const img = doc.querySelector('img')
    if (img) return { width: img.naturalWidth, height: img.naturalHeight }

    // just show *something*, i guess...
    console.warn(new Error('Missing viewport properties'))
    return { width: 1000, height: 2000 }
}

/** Pages move this far (CSS pixels) with a finger before it's a swipe. */
const SWIPE_START = 8
/** the page turns when a swipe ends past this part of the width, or is this fast (pixels per ms) */
const SWIPE_FAR = 0.25
const SWIPE_FAST = 0.35

// Nodaro: mostly rewritten. Each spread (one page, or two side by side) has a "sheet" of its own, which
// scrolls when it's larger than the screen. The sheets before and after the one shown are made ready
// out of sight, so a page turns at once and a swipe shows what's coming. Only the sheet shown is told
// to the app ('load', highlights, ink).
export class FixedLayout extends HTMLElement {
    static observedAttributes = ['zoom', 'fit']
    #root = this.attachShadow({ mode: 'closed' })
    #observer = new ResizeObserver(() => this.#resized())
    #spreads = []
    defaultViewport
    /** 'auto' | 'one' | 'two' pages at a time */
    #pages = 'auto'
    /** what the book says of it */
    #bookSpread
    /** the book leaves the pairs to us (a comic) */
    #free = false
    /** pictures found to go over two pages */
    #wide = new Set()
    /** one page at a time, as things are now */
    #alone = false
    #rtl = false
    /** the sheet shown */
    #sheet = null
    /** the page it was gone to for (of two) */
    #section = null
    /** where it's going: another turn goes on from there */
    #goal = null
    /** spread → sheet: those beside it, and one being gone to */
    #near = new Map()
    /** section → its page's address, while it's needed */
    #srcs = new Map()
    #loading = Promise.resolve()
    #going = 0
    #sliding = null
    /** a page is sliding in: done when it's the one shown */
    #showing = null
    #swipe = null
    #idle
    #whenHidden = () => document.hidden && this.#sliding?.finish()
    #zoom
    /** zoomed by hand, for this page only */
    #passing = false
    #zooming = 0
    #scale = 1
    #fitScale = 1
    #overlays = new WeakMap()
    /** set by the app: is this touch one to leave alone (the hand holding a pencil)? */
    ignoreTouch
    constructor() {
        super()

        const sheet = new CSSStyleSheet()
        this.#root.adoptedStyleSheets = [sheet]
        sheet.replaceSync(`:host {
            display: block;
            position: relative;
            width: 100%;
            height: 100%;
            overflow: hidden;
            touch-action: pan-x pan-y;
        }
        .sheet {
            position: absolute;
            inset: 0;
            display: flex;
            justify-content: safe center;
            align-items: safe center;
            overflow: auto;
            overscroll-behavior: contain;
        }
        .sheet.near {
            visibility: hidden;
            pointer-events: none;
            overflow: hidden;
        }
        .sheet.near.seen, .sheet.near.seen iframe {
            visibility: visible !important;
        }
        .sheet.near:not(.seen) iframe {
            visibility: hidden !important;
        }`)

        this.#observer.observe(this)
        this.#listenSwipes(this)
        document.addEventListener('visibilitychange', this.#whenHidden)
    }
    attributeChangedCallback(name, old, value) {
        if (name === 'zoom') {
            this.#zoom = value === null ? undefined : parseFloat(value)
            this.#passing = false
        }
        if (old !== value) this.#render()
    }

    // --- pages ------------------------------------------------------------------
    #load(section) {
        let src = this.#srcs.get(section)
        if (!src) {
            // (one after the other: pages that share a file would both make its address)
            src = this.#loading.catch(() => {}).then(() => section.load?.())
            this.#loading = src
            this.#srcs.set(section, src)
            src.catch(() => this.#srcs.get(section) === src && this.#srcs.delete(section))
        }
        return src
    }
    /** pages left behind don't stay in memory */
    #forget() {
        const used = new Set([this.#sheet, ...this.#near.values()]
            .flatMap(s => s ? inOrder(s.spread) : []))
        for (const [section, src] of [...this.#srcs]) {
            if (used.has(section)) continue
            this.#srcs.delete(section)
            const drop = () => this.#srcs.has(section) || section.unload?.()
            src.then(drop, drop)
        }
    }
    async #createFrame(sheet, section) {
        const element = document.createElement('div')
        element.setAttribute('dir', 'ltr')
        const iframe = document.createElement('iframe')
        element.append(iframe)
        Object.assign(iframe.style, {
            border: '0',
            // Nodaro: not `display: none` while it loads (see paginator.js)
            visibility: 'hidden',
            position: 'absolute',
            overflow: 'hidden',
        })
        // `allow-scripts` is needed for events because of WebKit bug
        // https://bugs.webkit.org/show_bug.cgi?id=218086
        iframe.setAttribute('sandbox', 'allow-same-origin allow-scripts')
        iframe.setAttribute('scrolling', 'no')
        iframe.setAttribute('part', 'filter')
        element.style.position = 'relative'
        sheet.el.append(element)
        if (!section) return { blank: true, element, iframe }
        const srcOption = await this.#load(section)
        const srcOptionIsString = typeof srcOption === 'string'
        const src = srcOptionIsString ? srcOption : srcOption?.src
        const onZoom = srcOptionIsString ? null : srcOption?.onZoom
        if (!src) return { blank: true, element, iframe }
        await new Promise(resolve => {
            iframe.addEventListener('load', resolve, { once: true })
            iframe.src = src
        })
        const doc = iframe.contentDocument
        const { width, height } = getViewport(doc, this.defaultViewport)
        // (a picture is drawn at once when its page comes)
        doc.querySelector('img')?.decode?.().catch(() => {})
        return {
            section, element, iframe, onZoom,
            index: this.book.sections.indexOf(section),
            width: parseFloat(width),
            height: parseFloat(height),
        }
    }
    /** a spread's pages, made ready out of sight */
    #prepare(spread) {
        const was = this.#near.get(spread)
        if (was) return was
        const el = document.createElement('div')
        el.className = 'sheet near'
        el.inert = true
        const sheet = { spread, el, frames: [], ready: false }
        const gone = new Promise(resolve => sheet.gone = resolve)
        this.#root.append(el)
        this.#near.set(spread, sheet)
        const { left, right, center } = spread
        const all = Promise.all((center ? [center] : [left, right])
            .map(section => this.#createFrame(sheet, section)))
        // (a page taken away while it loads never says it has)
        sheet.done = Promise.race([gone, all.then(frames => {
            sheet.frames = frames
            sheet.ready = true
            this.#layOut(sheet)
        })])
        sheet.done.catch(() => {
            if (this.#near.get(spread) === sheet) this.#near.delete(spread)
            this.#remove(sheet)
        })
        return sheet
    }
    #remove(sheet) {
        sheet.el.remove()
        sheet.gone()
        for (const pass of sheet.passes ?? []) pass.remove()
    }
    /** the pictures in it that go over two pages, though they were paired */
    #wideIn(sheet) {
        if (!this.#free || sheet.spread.center) return []
        const wide = sheet.frames.filter(f => f.width > f.height * 1.1)
        // (two were asked for, and all its pages are wide: they're no exception)
        if (this.#pages === 'two' && wide.length === 2) return []
        return wide.map(f => f.section)
    }
    /** Pages turned out to be wide: they're shown alone. Going back, the pages already read stay as they were. */
    #split(sheet, back) {
        const wide = this.#wideIn(sheet)
        if (!wide.length) return false
        for (const section of wide) this.#wide.add(section)
        const i = this.#spreads.indexOf(sheet.spread)
        if (i < 0) return true
        const pages = inOrder(sheet.spread, this.#rtl)
        if (back) this.#spreads.splice(i, 1, ...pages.map(center => ({ center })))
        else this.#spreads.splice(i, Infinity, ...this.#pair(this.book.sections.indexOf(pages[0])))
        return true
    }
    #pair(from = 0) {
        return pairPages(this.book.sections, {
            rtl: this.#rtl, alone: this.#alone, wide: this.#wide, centered: this.#free, from })
    }
    /** makes the pages before and after ready, and lets go of the others */
    #prepareNear() {
        clearTimeout(this.#idle)
        if (!this.#sheet) return
        const [next, prev] = [1, -1].map(d => this.#beside(d))
        for (const [spread, sheet] of [...this.#near]) {
            if (spread === next || spread === prev || spread === this.#goal) continue
            this.#near.delete(spread)
            this.#remove(sheet)
        }
        this.#forget()
        this.#idle = setTimeout(async () => {
            for (const [spread, back] of [[next, false], [prev, true]]) {
                if (!spread || this.#beside(back ? -1 : 1) !== spread) continue
                const sheet = this.#prepare(spread)
                try {
                    await sheet.done
                } catch {
                    // (going to it tries again, and says so)
                    continue
                }
                if (this.#near.get(spread) === sheet && sheet.ready && !this.#swipe?.on && !this.#sliding
                    && this.#split(sheet, back)) return this.#prepareNear()
            }
        }, 60)
    }
    /** the spread after (1) or before (-1) the one shown */
    #beside(d) {
        const at = this.#sheet && this.getSpreadOf(this.#section)
        return at ? this.#spreads[at.index + d] : undefined
    }

    // --- how large ----------------------------------------------------------------
    #layOut(sheet) {
        if (!sheet?.ready) return
        const { width: W, height: H } = this.getBoundingClientRect()
        if (!W || !H) return
        const { el, frames } = sheet
        const shown = sheet === this.#sheet
        const blankWidth = frames.find(f => f.width)?.width ?? 0
        const blankHeight = frames.find(f => f.height)?.height ?? 0
        const width = frames.reduce((sum, f) => sum + (f.width ?? blankWidth), 0)
        const height = Math.max(...frames.map(f => f.height ?? blankHeight))
        const byWidth = this.getAttribute('fit') === 'width'
        // (a scroll bar that takes room)
        const bar = byWidth && height * W / width > H + 1 ? this.#barWidth() : 0
        const fit = (byWidth ? (W - bar) / width : Math.min(W / width, H / height)) || 1
        const scale = this.#zoom > 0 && (shown || !this.#passing) ? this.#zoom : fit
        if (shown) {
            this.#scale = scale
            this.#fitScale = fit
        }
        for (const { element, iframe, width, height, blank, onZoom } of frames) {
            if (onZoom) onZoom({ doc: iframe.contentDocument, scale })
            const iframeScale = onZoom ? scale : 1
            Object.assign(iframe.style, {
                width: `${width * iframeScale}px`,
                height: `${height * iframeScale}px`,
                transform: onZoom ? 'none' : `scale(${scale})`,
                transformOrigin: 'top left',
                display: blank ? 'none' : 'block',
                visibility: 'visible',
                position: 'static',
            })
            Object.assign(element.style, {
                width: `${(width ?? blankWidth) * scale}px`,
                height: `${(height ?? blankHeight) * scale}px`,
                overflow: 'hidden',
                display: 'block',
                flexShrink: '0',
                marginBlock: 'auto',
            })
        }
        el.style.overflowX = scale <= fit * 1.001 ? 'hidden' : ''
        if (scale <= fit * 1.001 && !byWidth) el.style.overflowY = 'hidden'
        else el.style.overflowY = ''
    }
    #bar
    #barWidth() {
        if (this.#bar === undefined) {
            const probe = document.createElement('div')
            probe.style.cssText = 'position:absolute;visibility:hidden;width:60px;height:60px;overflow:scroll'
            this.#root.append(probe)
            this.#bar = probe.offsetWidth - probe.clientWidth
            probe.remove()
        }
        return this.#bar
    }
    #render() {
        this.#layOut(this.#sheet)
        for (const sheet of this.#near.values()) this.#layOut(sheet)
    }
    #resized() {
        const { width, height } = this.getBoundingClientRect()
        // (not shown: it's laid out when it is again)
        if (!width || !height || !this.book) return
        if (this.#aloneNow() !== this.#alone) this.#repair()
        this.#render()
    }
    #aloneNow() {
        if (this.#pages !== 'auto') return this.#pages === 'one'
        if (this.#bookSpread === 'none') return true
        if (this.#bookSpread === 'both' || this.#bookSpread === 'portrait') return false
        const { width, height } = this.getBoundingClientRect()
        return width && height ? height > width : this.#alone
    }
    /** other pairs: the page it's on (or is going to) is shown again with its new ones */
    #repair() {
        this.#alone = this.#aloneNow()
        const goal = this.#goal && inOrder(this.#goal, this.#rtl)
        const section = goal?.includes(this.#section) ? this.#section : goal?.[0]
        this.#spreads = this.#pair()
        if (section) this.#go(section, 'anchor').catch(e => console.warn(e))
    }
    /** `pages`: 'auto' (two when there's room), 'one' or 'two'. `rtl`: read from right to left. */
    setLayout({ pages = this.#pages, rtl = this.#rtl }) {
        if (pages === this.#pages && rtl === this.#rtl) return
        this.#pages = pages
        this.#rtl = rtl
        this.#wide.clear()
        this.#repair()
    }
    get scale() {
        return this.#scale
    }
    /** the scale at which the page fits */
    get fitScale() {
        return this.#fitScale
    }
    /** Zooms, keeping what's at this place of the window where it is. `passing`: only until the page is turned. */
    zoomAt(scale, x, y, { passing = false } = {}) {
        this.#zooming++
        this.#zoomAt(scale, x, y, passing)
    }
    #zoomAt(scale, x, y, passing) {
        const sheet = this.#sheet
        if (!sheet) return
        const far = ({ left, right }) => Math.max(left - x, x - right, 0)
        const { element } = sheet.frames.filter(f => !f.blank)
            .sort((a, b) => far(a.element.getBoundingClientRect()) - far(b.element.getBoundingClientRect()))[0] ?? {}
        if (!element) return
        const a = element.getBoundingClientRect()
        const [fx, fy] = [(x - a.left) / a.width, (y - a.top) / a.height]
        this.setAttribute('zoom', String(scale))
        this.#passing = passing
        const b = element.getBoundingClientRect()
        sheet.el.scrollBy({ left: b.left + fx * b.width - x, top: b.top + fy * b.height - y, behavior: 'instant' })
    }
    /** The same, over `ms`; to the size that fits, it's no longer zoomed. */
    zoomTo(scale, x, y, { passing = false, ms = 0 } = {}) {
        const from = this.#scale
        const turn = ++this.#zooming
        const start = performance.now()
        const step = now => {
            if (turn !== this.#zooming || !this.isConnected) return
            const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1
            this.#zoomAt(from * (scale / from) ** (1 - (1 - t) ** 3), x, y, passing)
            if (t < 1) requestAnimationFrame(step)
            else if (scale <= this.#fitScale * 1.05) this.removeAttribute('zoom')
        }
        step(start)
    }
    /** how far the page still goes on that way, larger than the screen */
    room(way) {
        const el = this.#sheet?.el
        if (!el) return 0
        const { scrollLeft, scrollTop } = el
        const across = el.style.overflowX === 'hidden' ? 0 : el.scrollWidth - el.clientWidth
        const down = el.style.overflowY === 'hidden' ? 0 : el.scrollHeight - el.clientHeight
        // (sizes are rounded)
        const left = { left: scrollLeft, right: across - scrollLeft, up: scrollTop, down: down - scrollTop }[way]
        return left > 2 ? left : 0
    }
    scrollBy(...args) {
        this.#sheet?.el.scrollBy(...args)
    }

    // --- turning -------------------------------------------------------------------
    open(book) {
        this.book = book
        const { rendition } = book
        this.#bookSpread = rendition?.spread
        this.defaultViewport = rendition?.viewport
        this.#rtl = book.dir === 'rtl'
        this.#free = !rendition?.spread && !book.sections.some(s => s.pageSpread)
        this.#alone = this.#aloneNow()
        this.#spreads = this.#pair()
    }
    get rtl() {
        return this.#rtl
    }
    get index() {
        return this.book.sections.indexOf(this.#section)
    }
    get atStart() {
        return this.#goal !== null && this.#goal === this.#spreads[0]
    }
    get atEnd() {
        return this.#goal !== null && this.#goal === this.#spreads.at(-1)
    }
    #reportLocation(reason) {
        this.dispatchEvent(new CustomEvent('relocate', { detail:
            { reason, range: null, index: this.index, fraction: 0, size: 1 } }))
    }
    getSpreadOf(section) {
        const spreads = this.#spreads
        for (let index = 0; index < spreads.length; index++) {
            const { left, right, center } = spreads[index]
            if (!section) break
            if (left === section) return { index, side: 'left' }
            if (right === section) return { index, side: 'right' }
            if (center === section) return { index, side: 'center' }
        }
    }
    /** `d`: a page on (1) or back (-1), which slides; `dx`: from where a swipe left it */
    async #go(section, reason, { d = 0, dx = 0 } = {}) {
        const turn = ++this.#going
        this.#sliding?.finish()
        let sheet
        try {
            for (;;) {
                const spread = this.#spreads[this.getSpreadOf(section)?.index]
                if (!spread) return
                this.#goal = spread
                // (the turn before this one ends first)
                while (this.#showing) await this.#showing
                if (turn !== this.#going) return
                if (spread === this.#sheet?.spread) {
                    this.#section = section
                    this.#rest()
                    return
                }
                sheet = this.#prepare(spread)
                await sheet.done
                // (another turn came, or the book was closed)
                if (turn !== this.#going || !sheet.ready) return
                // (its page may have got another partner meanwhile)
                if (this.#spreads.includes(spread) && !this.#split(sheet, d < 0)) break
            }
        } catch (e) {
            // it isn't shown, so going to it again loads it again
            if (turn === this.#going) {
                this.#goal = this.#sheet?.spread ?? null
                this.#rest()
            }
            throw e
        }
        // (a page nobody sees doesn't slide: the browser would never finish it)
        if (d && this.#sheet && this.hasAttribute('animated') && this.clientWidth && !document.hidden) {
            let shown
            this.#showing = new Promise(resolve => shown = resolve)
            try {
                await this.#slide(sheet, d, dx)
            } finally {
                this.#showing = null
                shown()
            }
        }
        // (closed meanwhile)
        if (this.#near.get(sheet.spread) === sheet) this.#show(sheet, section, reason)
    }
    /** this sheet is the one shown now */
    #show(sheet, section, reason) {
        const old = this.#sheet
        this.#near.delete(sheet.spread)
        if (reason !== 'anchor' && this.#passing) this.removeAttribute('zoom')
        this.#sheet = sheet
        this.#section = section
        const { el, frames } = sheet
        el.className = 'sheet'
        el.inert = false
        el.style.transform = ''
        if (old) this.#remove(old)
        this.#rest()
        // a place over each page for the app's own layer (ink). It goes through two shadow roots:
        // a child of <foliate-view> with slot="page-3" lies over page 3, and moves, scrolls and scales with it
        sheet.passes = []
        for (const { index, element } of frames) {
            if (index === undefined) continue
            const over = document.createElement('slot')
            const pass = document.createElement('slot')
            over.name = pass.name = pass.slot = `page-${index}`
            element.append(over)
            this.append(pass)
            sheet.passes.push(pass)
        }
        this.#layOut(sheet)
        // (where reading a page larger than the screen starts)
        el.scrollTop = 0
        el.scrollLeft = this.#rtl ? el.scrollWidth : 0
        for (const { index, iframe } of frames) {
            if (index === undefined) continue
            const doc = iframe.contentDocument
            this.#listenSwipes(doc)
            // (no zooming by the browser itself; it scrolls)
            if (doc.documentElement.style) doc.documentElement.style.touchAction = 'pan-x pan-y'
            this.dispatchEvent(new CustomEvent('load', { detail: { doc, index } }))
            // Nodaro: highlights, drawn inside the page so they scale with it
            if (doc.body) this.dispatchEvent(new CustomEvent('create-overlayer', {
                detail: {
                    doc, index,
                    attach: overlayer => {
                        doc.documentElement.append(overlayer.element)
                        this.#overlays.set(doc, { index, overlayer })
                        doc.fonts?.ready.then(() => overlayer.redraw())
                    },
                },
            }))
        }
        this.#reportLocation(reason)
        this.#prepareNear()
    }
    /** everything in its place: nothing half turned */
    #rest() {
        if (this.#sheet) this.#sheet.el.style.transform = ''
        for (const { el } of this.#near.values()) {
            el.classList.remove('seen')
            el.style.transform = ''
        }
    }
    /** on which side the next (1) or previous (-1) page lies: 1 is the right */
    #sideOf(d) {
        return this.#rtl ? -d : d
    }
    /** the page goes out, the new one comes in beside it (sheet: null – back where it was) */
    async #slide(sheet, d, dx, ms = 240) {
        const W = this.clientWidth
        const side = this.#sideOf(d)
        const out = this.#sheet.el
        const to = sheet ? -side * W : 0
        const moves = [[out, dx, to]]
        const other = sheet ?? this.#near.get(this.#beside(d))
        for (const near of this.#near.values()) near.el.classList.toggle('seen', near === other)
        if (other) {
            moves.push([other.el, dx + side * W, to + side * W])
        }
        const run = moves.map(([el, a, b]) => {
            el.style.transform = `translateX(${b}px)`
            return el.animate([{ transform: `translateX(${a}px)` }, { transform: `translateX(${b}px)` }],
                { duration: ms * Math.max(0.35, Math.abs(to - dx) / W), easing: 'cubic-bezier(.2,.7,.3,1)' })
        })
        const sliding = {
            finish: () => run.forEach(a => a.finish()),
            finished: Promise.all(run.map(a => a.finished)).catch(() => {}),
        }
        this.#sliding = sliding
        await sliding.finished
        if (this.#sliding === sliding) this.#sliding = null
    }
    async goTo(target) {
        const { index, anchor } = await target
        this.#resized()
        const { sections } = this.book
        const section = sections[index]?.hidden ? sections.find((s, i) => i > index && !s.hidden) : sections[index]
        if (!section) return
        await this.#go(section)
        if (typeof anchor !== 'function' || this.#section !== section) return
        const frame = this.#sheet?.frames.find(f => f.section === section)
        try {
            if (frame) await this.scrollToAnchor(anchor(frame.iframe.contentDocument))
        } catch {
            // (the place isn't on the page)
        }
    }
    /** brings a passage into sight, on a page larger than the screen */
    async scrollToAnchor(anchor) {
        const frame = anchor?.getBoundingClientRect && (anchor.startContainer ?? anchor).ownerDocument?.defaultView?.frameElement
        const el = this.#sheet?.el
        if (!frame || !el?.contains(frame)) return
        const at = anchor.getBoundingClientRect()
        const page = frame.getBoundingClientRect()
        const by = page.width / (frame.offsetWidth || page.width)
        const box = el.getBoundingClientRect()
        const [left, top, width, height] = [page.left + at.left * by, page.top + at.top * by, at.width * by, at.height * by]
        // (the whole page, or nothing at all)
        if (!height || height > page.height * 0.9) return
        const off = (from, size, start, room) => from >= start && from + size <= start + room ? 0
            : size > room ? from - start : from + size / 2 - start - room / 2
        el.scrollBy({ left: off(left, width, box.left, box.width), top: off(top, height, box.top, box.height), behavior: 'instant' })
    }
    async #turn(d, reason, dx) {
        if (!this.#goal) this.#resized()
        const at = this.#goal ? this.getSpreadOf(inOrder(this.#goal, this.#rtl)[0])?.index ?? -1 : -1
        const spread = this.#spreads[at + d]
        if (!spread) return
        const pages = inOrder(spread, this.#rtl)
        await this.#go(d > 0 ? pages[0] : pages.at(-1), reason, { d, dx })
    }
    next() {
        return this.#turn(1, 'page')
    }
    prev() {
        return this.#turn(-1, 'page')
    }

    // --- swiping -------------------------------------------------------------------
    #listenSwipes(on) {
        const listen = (type, f) => on.addEventListener(type, e => {
            // (what the app draws over a page isn't the page)
            if (on !== this || e.target === this) f(e)
        }, { passive: false })
        listen('touchstart', e => {
            const t = e.touches[0]
            if (this.#swipe?.on) this.#swipeEnd(false)
            // (swiping on, page after page)
            else this.#sliding?.finish()
            this.#swipe = e.touches.length === 1 && t.touchType !== 'stylus'
                && this.#sheet && !this.ignoreTouch?.()
                ? { x: t.screenX, y: t.screenY, dx: 0, last: [], on: false } : null
        })
        listen('touchmove', e => {
            const s = this.#swipe
            if (!s) return
            const t = e.touches[0]
            const dx = t.screenX - s.x
            const dy = t.screenY - s.y
            if (!s.on) {
                if (Math.hypot(dx, dy) < SWIPE_START) return
                // up and down, a page that still goes on that way, or text being selected
                if (Math.abs(dx) < Math.abs(dy) * 1.2 || this.room(dx < 0 ? 'right' : 'left')
                    || on.getSelection?.()?.type === 'Range' || !e.cancelable) {
                    this.#swipe = null
                    return
                }
                s.on = true
                s.x += Math.sign(dx) * SWIPE_START
            }
            if (e.cancelable) e.preventDefault()
            s.last.push([e.timeStamp, t.screenX])
            while (s.last.length > 2 && e.timeStamp - s.last[0][0] > 90) s.last.shift()
            this.#drag(t.screenX - s.x)
        })
        listen('touchend', e => {
            if (this.#swipe?.on && !e.touches.length) this.#swipeEnd(true, e.timeStamp)
            else if (!e.touches.length) this.#swipe = null
        })
        listen('touchcancel', () => this.#swipe?.on ? this.#swipeEnd(false) : this.#swipe = null)
    }
    #drag(dx) {
        const d = this.#sideOf(dx < 0 ? 1 : -1)
        const spread = this.#beside(d)
        // (nothing there: it gives a little)
        if (!spread) dx /= 4
        const sheet = spread && this.#prepare(spread)
        for (const near of this.#near.values()) near.el.classList.toggle('seen', near === sheet)
        this.#swipe.dx = dx
        this.#sheet.el.style.transform = `translateX(${dx}px)`
        if (sheet) sheet.el.style.transform = `translateX(${dx + (dx < 0 ? 1 : -1) * this.clientWidth}px)`
    }
    #swipeEnd(turns, now = 0) {
        const { dx, last } = this.#swipe
        this.#swipe = null
        const d = this.#sideOf(dx < 0 ? 1 : -1)
        const [t0, x0] = last[0] ?? [0, 0]
        const [t1, x1] = last.at(-1) ?? [0, 0]
        // (held still before it was lifted: not a flick)
        const speed = t1 > t0 && now - t1 < 100 ? (x1 - x0) / (t1 - t0) : 0
        const same = Math.sign(speed) === Math.sign(dx)
        const far = Math.abs(dx) > this.clientWidth * SWIPE_FAR && (same || Math.abs(speed) < SWIPE_FAST)
        if (turns && this.#beside(d) && (far || same && Math.abs(speed) > SWIPE_FAST))
            return this.#turn(d, 'snap', dx).catch(e => console.warn(e))
        if (!this.hasAttribute('animated') || !this.clientWidth || document.hidden) return this.#rest()
        this.#slide(null, d, dx).then(() => this.#swipe?.on || this.#sliding || this.#rest())
    }

    // the pages laid out now
    get laidOut() {
        return this.#sheet?.frames.flatMap(f => f.index ?? []) ?? []
    }
    getContents() {
        return (this.#sheet?.frames ?? []).filter(f => !f.blank).map(({ iframe, index }) => ({
            doc: iframe.contentDocument,
            index,
            ...this.#overlays.get(iframe.contentDocument),
        }))
    }
    destroy() {
        this.#going++
        this.#zooming++
        clearTimeout(this.#idle)
        this.#observer.unobserve(this)
        document.removeEventListener('visibilitychange', this.#whenHidden)
        this.#sliding?.finish()
        for (const sheet of this.#near.values()) this.#remove(sheet)
        this.#near.clear()
        this.#sheet = this.#goal = null
        this.#forget()
    }
}

customElements.define('foliate-fxl', FixedLayout)
