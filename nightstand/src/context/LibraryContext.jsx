import { createContext, useContext, useCallback, useMemo } from 'react'
import { useHub } from './HubContext'
import { withReadStatus, readStatusToShelf, shelfPatch } from '../utils/bookModel'

// Compatibility layer: the Shelf, Match, Roulette, Insights and Releases pages
// were written against a localStorage library with StoryGraph `readStatus`.
// The books now live in the hub; this exposes them in the old shape.
const LibraryContext = createContext(null)

export function LibraryProvider({ children }) {
  const hub = useHub()
  const books = useMemo(() => hub.books.map(withReadStatus), [hub.books])

  const getById = useCallback((id) => books.find(b => b.id === id) || null, [books])

  const setStatus = useCallback((id, readStatus) => {
    const book = books.find(b => b.id === id)
    if (book) hub.update(id, shelfPatch(book, readStatusToShelf(readStatus, book)))
  }, [books, hub])

  const value = useMemo(() => ({
    books,
    getById,
    setStatus,
    updateBook: hub.update,
    removeBook: hub.remove,
  }), [books, getById, setStatus, hub.update, hub.remove])

  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
}

export function useLibrary() {
  return useContext(LibraryContext)
}
