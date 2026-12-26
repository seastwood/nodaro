// Nodaro (not part of foliate-js): the large first letters of a chapter ("drop caps"), kept whole on their page.
//
// Such a letter often stands a little higher than its line's box (a tight line height, or a negative margin). In the
// middle of a page that shows; at the top of one, that part is cut off, and Safari paints it at the bottom of the page
// before. So a paragraph whose letter rises above its page gets just enough room over it. Only styles change, never the
// elements: places in the book (CFIs) still fit.

const found = new WeakMap()
const pad = 'padding-top'

const large = (style, than) => parseFloat(style.fontSize) >= parseFloat(than.fontSize) * 1.4

/** the letter's text, in the block it starts */
const find = doc => {
    const caps = []
    const { defaultView: win } = doc
    const seen = new Set()
    const walker = doc.createTreeWalker(doc.body, 4 /* text */)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.data.trim()) continue
        // the block of text it's in (the letter itself may float, which makes it a block too)
        let block = node.parentElement
        for (; block && block !== doc.body; block = block.parentElement) {
            const { display, cssFloat } = win.getComputedStyle(block)
            if (cssFloat === 'none' && !/^(inline|contents|ruby|none)/.test(display)) break
        }
        // (only what a block starts with)
        if (!block || seen.has(block)) continue
        seen.add(block)
        if (block === doc.body) continue
        const own = win.getComputedStyle(block)
        const by = node.parentElement
        if (by !== block && node.data.trim().length <= 3 && large(win.getComputedStyle(by), own))
            caps.push({ block, node, by })
        else if (large(win.getComputedStyle(block, '::first-letter'), own))
            caps.push({ block, node, by: block, pseudo: '::first-letter' })
    }
    return caps.map(cap => ({
        ...cap,
        was: [pad, 'orphans'].map(k => [k, cap.block.style.getPropertyValue(k), cap.block.style.getPropertyPriority(k)]),
        changed: false,
    }))
}

/** where the ink of the letter starts and ends, from the top of its page */
const inkOf = ({ node, by, pseudo }, context) => {
    const doc = node.ownerDocument
    const start = node.data.search(/\S/)
    const length = pseudo ? node.data.slice(start).match(/^\p{P}*./u)?.[0].length ?? 1 : node.data.trim().length
    const range = doc.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + length)
    const rect = range.getClientRects()[0]
    if (!rect?.height) return null
    const style = doc.defaultView.getComputedStyle(by, pseudo)
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
    const text = range.toString()
    const m = context.measureText(style.textTransform === 'uppercase' ? text.toUpperCase() : text)
    const above = m.fontBoundingBoxAscent - m.actualBoundingBoxAscent
    return { top: rect.top + (Number.isFinite(above) ? above : 0), height: m.actualBoundingBoxAscent || rect.height }
}

/** call it when the chapter has been laid out; it lays it out again only where a letter doesn't fit */
export const fitDropCaps = doc => {
    let caps = found.get(doc)
    if (!caps) found.set(doc, caps = find(doc))
    if (!caps.length) return
    for (const cap of caps) {
        if (!cap.changed) continue
        for (const [k, value, priority] of cap.was) cap.block.style.setProperty(k, value, priority)
        cap.changed = false
    }
    const context = doc.createElement('canvas').getContext('2d')
    // (in order: room made for one moves those after it)
    for (const cap of caps) {
        const { block } = cap
        const style = doc.defaultView.getComputedStyle(block)
        const set = (k, v) => {
            block.style.setProperty(k, v, 'important')
            cap.changed = true
        }
        const ink = inkOf(cap, context)
        if (!ink) continue
        // the lines beside it stay with it
        const lines = Math.min(6, Math.ceil(ink.height / parseFloat(style.lineHeight)))
        if (lines > (parseInt(style.orphans) || 2)) set('orphans', String(lines))
        const { top } = lines > 2 ? inkOf(cap, context) ?? ink : ink
        if (top < -0.5) set(pad, `${parseFloat(style.paddingTop) + Math.ceil(-top) + 1}px`)
    }
}
