// Nodaro: which pages of a comic or a laid-out book are shown side by side (the pairing of
// foliate-js, taken out of fixed-layout.js so pairs can be made again, from any page on)

/** The pages of a spread, in the order they're read. */
export const inOrder = ({ left, right, center }, rtl) =>
    center ? [center] : (rtl ? [right, left] : [left, right]).filter(x => x)

/**
 * `alone`: every page by itself. `wide`: pictures that go over two pages, shown by themselves.
 * `centered`: a page without a partner is in the middle, not beside an empty half.
 * `from`: only the pages from there on, starting with a new pair.
 */
export const pairPages = (sections, { rtl = false, alone = false, wide, centered = false, from = 0 } = {}) => {
    // (`hidden`: a file that's counted, but isn't a page)
    if (alone) return sections.slice(from).filter(s => !s.hidden).map(section => ({ center: section }))
    const cover = sections.findIndex(s => !s.hidden)
    const ltr = !rtl
    const spreads = sections.reduce((arr, section, i) => {
        if (i < from || section.hidden) return arr
        const isCover = i === cover
        const last = arr[arr.length - 1]
        const pageSpread = wide?.has(section) ? 'center' : section.pageSpread
        const newSpread = () => {
            const spread = {}
            arr.push(spread)
            return spread
        }
        if (pageSpread === 'center') {
            const spread = last.left || last.right || last.center ? newSpread() : last
            spread.center = section
        }
        else if (pageSpread === 'left') {
            const spread = last.center || last.left || ltr && !isCover ? newSpread() : last
            spread.left = section
        }
        else if (pageSpread === 'right') {
            const spread = last.center || last.right || rtl && !isCover ? newSpread() : last
            spread.right = section
        }
        else if (ltr) {
            if (last.center || last.right) newSpread().left = section
            else if (last.left || isCover) last.right = section
            else last.left = section
        }
        else {
            if (last.center || last.left) newSpread().right = section
            else if (last.right || isCover) last.left = section
            else last.right = section
        }
        return arr
    }, [{}]).filter(s => s.left || s.right || s.center)
    return centered ? spreads.map(s => {
        const pages = inOrder(s, rtl)
        return pages.length === 1 ? { center: pages[0] } : s
    }) : spreads
}
