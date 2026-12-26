import { Store } from './store'

/**
 * Whether the Books page is open. On its own, as the app has it from the start: the page's list
 * (lib/bookShelf.ts) loads with the page.
 */
export const booksPage = new Store<{ open: boolean }>({ open: false })
export const showBooks = () => booksPage.set({ open: true })
export const closeBooks = () => {
  if (booksPage.get().open) booksPage.set({ open: false })
}
