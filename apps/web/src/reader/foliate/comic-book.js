export const makeComicBook = async ({ entries, loadBlob, loadText, getSize }, file) => {
    const cache = new Map()
    const urls = new Map()
    const load = async name => {
        if (cache.has(name)) return cache.get(name)
        const src = URL.createObjectURL(await loadBlob(name,
            // Nodaro: unlike the others, an SVG only shows with its type
            /\.svg$/i.test(name) ? 'image/svg+xml' : undefined))
        const page = URL.createObjectURL(
            new Blob([`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin: 0"><img src="${src}"></body></html>`], { type: 'text/html' }))
        urls.set(name, [src, page])
        cache.set(name, page)
        return page
    }
    const unload = name => {
        urls.get(name)?.forEach?.(url => URL.revokeObjectURL(url))
        urls.delete(name)
        cache.delete(name)
    }

    const exts = ['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp', '.svg', '.jxl', '.avif']
    const files = entries
        .map(entry => entry.filename)
        // Nodaro: endings in capitals too
        .filter(name => exts.some(ext => name.toLowerCase().endsWith(ext)))
        .sort(new Intl.Collator([], { numeric: true }).compare)
    // Nodaro: the hidden files a Mac puts in a zip aren't pages. They keep their number, as ink and places
    // in a comic go by it
    const junk = name => /(^|\/)(__MACOSX\/|\._)/.test(name)
    const pages = files.filter(name => !junk(name))
    if (!pages.length) throw new Error('No supported image files in archive')

    const book = {}
    book.getCover = () => loadBlob(pages[0], /\.svg$/i.test(pages[0]) ? 'image/svg+xml' : undefined)
    book.metadata = { title: file.name }
    book.sections = files.map(name => ({
        id: name,
        load: () => load(name),
        unload: () => unload(name),
        size: junk(name) ? 0 : getSize(name),
        hidden: junk(name),
    }))
    book.toc = pages.map(name => ({ label: name, href: name }))
    book.rendition = { layout: 'pre-paginated' }
    // Nodaro: a manga that says so is read from right to left
    const info = entries.find(entry => /(^|\/)ComicInfo\.xml$/i.test(entry.filename))
    const about = info && await Promise.resolve(loadText?.(info.filename)).catch(() => null)
    if (/<Manga>\s*YesAndRightToLeft\s*</i.test(about ?? '')) book.dir = 'rtl'
    book.resolveHref = href => ({ index: book.sections.findIndex(s => s.id === href) })
    book.splitTOCHref = href => [href, null]
    book.getTOCFragment = doc => doc.documentElement
    book.destroy = () => {
        for (const arr of urls.values())
            for (const url of arr) URL.revokeObjectURL(url)
    }
    return book
}
