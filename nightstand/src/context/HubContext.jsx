import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { fetchHub, putBook, deleteBook, checkLibby, getToken, setToken, clearToken, HubAuthError } from '../api/hub'

// Server-synced hub list (Cloudflare KV via the site Worker), shared across
// devices. Polls while the tab is visible so phone adds show up on the Mac.
const HubContext = createContext(null)
const POLL_MS = 30_000

export function HubProvider({ children }) {
  const [books, setBooks] = useState([])
  const [status, setStatus] = useState(getToken() ? 'loading' : 'needs-key') // loading | ready | needs-key | error
  const [error, setError] = useState(null)
  const writes = useRef(0) // in-flight saves; skip applying polls meanwhile
  const booksRef = useRef(books)
  useEffect(() => { booksRef.current = books }, [books])

  const refresh = useCallback(async () => {
    if (!getToken()) { setStatus('needs-key'); return }
    try {
      const hub = await fetchHub()
      if (writes.current === 0) setBooks(hub.books || [])
      setStatus('ready')
      setError(null)
    } catch (e) {
      if (e instanceof HubAuthError) { clearToken(); setStatus('needs-key'); setError(e.message) }
      else { setStatus(s => s === 'ready' ? s : 'error'); setError(e.message) }
    }
  }, [])

  useEffect(() => {
    // Initial load + polling: syncing with an external store is what effects are for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
    const tick = () => { if (document.visibilityState === 'visible') refresh() }
    const id = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [refresh])

  const unlock = useCallback(async (key) => {
    setToken(key)
    setStatus('loading')
    await refresh()
  }, [refresh])

  const save = useCallback(async (book) => {
    setBooks(prev => {
      const exists = prev.some(b => b.id === book.id)
      return exists ? prev.map(b => b.id === book.id ? book : b) : [book, ...prev]
    })
    writes.current++
    try {
      const clean = { ...book }
      delete clean.libbyChecking
      await putBook(clean)
      setError(null)
    } catch (e) {
      setError(`Couldn't save "${book.title}": ${e.message}`)
    } finally {
      writes.current--
    }
    if (writes.current === 0) refresh()
  }, [refresh])

  const update = useCallback((id, patch) => {
    const book = booksRef.current.find(b => b.id === id)
    if (book) return save({ ...book, ...patch })
  }, [save])

  const remove = useCallback(async (id) => {
    setBooks(prev => prev.filter(b => b.id !== id))
    writes.current++
    try { await deleteBook(id) }
    catch (e) { setError(e.message) }
    finally { writes.current-- }
    if (writes.current === 0) refresh()
  }, [refresh])

  const refreshLibby = useCallback(async (id) => {
    const book = booksRef.current.find(b => b.id === id)
    if (!book) return
    setBooks(prev => prev.map(b => b.id === id ? { ...b, libbyChecking: true } : b))
    try {
      const libby = await checkLibby(book.title, book.authors?.[0])
      const latest = booksRef.current.find(b => b.id === id) || book
      await save({ ...latest, libby })
    } catch (e) {
      setBooks(prev => prev.map(b => b.id === id ? { ...b, libbyChecking: false } : b))
      setError(`Libby check failed: ${e.message}`)
    }
  }, [save])

  const value = useMemo(() => ({
    books, status, error, setError, unlock, refresh, save, update, remove, refreshLibby,
  }), [books, status, error, unlock, refresh, save, update, remove, refreshLibby])

  return <HubContext.Provider value={value}>{children}</HubContext.Provider>
}

export function useHub() {
  return useContext(HubContext)
}
