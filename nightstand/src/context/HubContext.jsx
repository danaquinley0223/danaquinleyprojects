import { createContext, useContext, useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { lookupScreen } from '../utils/screen'
import { fetchHub, saveBatch, checkLibby, getToken, setToken, clearToken, HubAuthError } from '../api/hub'

// The one book list for all of Nightstand, stored in Workers KV via the site
// Worker and shared across devices. Polls while the tab is visible so phone
// adds show up on the Mac.
//
// Saves are queued and flushed in batches: KV allows ~1 write/sec per key, and
// an import + cover enrichment can produce hundreds of updates in a row.
const HubContext = createContext(null)
const POLL_MS = 30_000
const FLUSH_MS = 1200

const TRANSIENT = ['libbyChecking', 'screenChecking']
function clean(book) {
  const out = { ...book }
  for (const k of TRANSIENT) delete out[k]
  return out
}

export function HubProvider({ children }) {
  const [books, setBooks] = useState([])
  const [status, setStatus] = useState(getToken() ? 'loading' : 'needs-key') // loading | ready | needs-key | error
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const booksRef = useRef(books)
  useEffect(() => { booksRef.current = books }, [books])
  const updatedAt = useRef(0)
  const queue = useRef({ upserts: new Map(), deletes: new Set() })
  const inFlight = useRef(false)
  const timer = useRef(null)
  const flushRef = useRef(() => {})
  const busy = () => inFlight.current || queue.current.upserts.size > 0 || queue.current.deletes.size > 0

  const refresh = useCallback(async () => {
    if (!getToken()) { setStatus('needs-key'); return }
    try {
      const hub = await fetchHub(updatedAt.current)
      if (!busy() && !hub.unchanged) {
        updatedAt.current = hub.updatedAt || 0
        setBooks(hub.books || [])
      }
      setStatus('ready')
    } catch (e) {
      if (e instanceof HubAuthError) { clearToken(); setStatus('needs-key'); setError(e.message) }
      else { setStatus(s => s === 'ready' ? s : 'error'); setError(e.message) }
    }
  }, [])

  const flush = useCallback(async () => {
    timer.current = null
    if (inFlight.current) return
    const { upserts, deletes } = queue.current
    if (!upserts.size && !deletes.size) return
    queue.current = { upserts: new Map(), deletes: new Set() }
    inFlight.current = true
    setSaving(true)
    let failed = false
    try {
      const res = await saveBatch([...upserts.values()].map(clean), [...deletes])
      updatedAt.current = res.updatedAt
    } catch (e) {
      failed = true
      // put the failed changes back (unless something newer replaced them)
      for (const [id, b] of upserts) if (!queue.current.upserts.has(id)) queue.current.upserts.set(id, b)
      for (const id of deletes) queue.current.deletes.add(id)
      setError(`Couldn't save changes: ${e.message}. Retrying…`)
    } finally {
      inFlight.current = false
    }
    if (busy()) {
      timer.current = setTimeout(() => flushRef.current(), failed ? FLUSH_MS * 4 : FLUSH_MS)
    } else {
      setSaving(false)
      setError(null)
    }
  }, [])

  useEffect(() => { flushRef.current = flush }, [flush])

  const schedule = useCallback(() => {
    if (!timer.current) timer.current = setTimeout(() => flushRef.current(), FLUSH_MS)
  }, [])

  useEffect(() => {
    // Initial load + polling: syncing with an external store is what effects are for.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh()
    const tick = () => { if (document.visibilityState === 'visible') refresh() }
    const id = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    // warn before closing the tab with unsaved changes
    const beforeUnload = (e) => { if (busy()) { flush(); e.preventDefault() } }
    window.addEventListener('beforeunload', beforeUnload)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', tick)
      window.removeEventListener('beforeunload', beforeUnload)
    }
  }, [refresh, flush])

  const unlock = useCallback(async (key) => {
    setToken(key)
    setStatus('loading')
    await refresh()
  }, [refresh])

  // Save whole books (insert or replace).
  const saveMany = useCallback((list) => {
    if (!list.length) return
    const byId = new Map(list.map(b => [b.id, b]))
    const apply = (prev) => {
      const prevIds = new Set(prev.map(b => b.id))
      const added = list.filter(b => !prevIds.has(b.id))
      return [...added, ...prev.map(b => byId.get(b.id) || b)]
    }
    booksRef.current = apply(booksRef.current)
    setBooks(apply)
    for (const b of list) {
      queue.current.upserts.set(b.id, b)
      queue.current.deletes.delete(b.id)
    }
    schedule()
  }, [schedule])

  const save = useCallback((book) => saveMany([book]), [saveMany])

  const update = useCallback((id, patch) => {
    const book = queue.current.upserts.get(id) || booksRef.current.find(b => b.id === id)
    if (book) saveMany([{ ...book, ...patch }])
  }, [saveMany])

  // Patch several books in one go: [[id, patch], …]
  const updateMany = useCallback((pairs) => {
    const list = pairs.map(([id, patch]) => {
      const book = queue.current.upserts.get(id) || booksRef.current.find(b => b.id === id)
      return book && { ...book, ...patch }
    }).filter(Boolean)
    saveMany(list)
  }, [saveMany])

  const remove = useCallback((id) => {
    booksRef.current = booksRef.current.filter(b => b.id !== id)
    setBooks(prev => prev.filter(b => b.id !== id))
    queue.current.upserts.delete(id)
    queue.current.deletes.add(id)
    schedule()
  }, [schedule])

  const refreshLibby = useCallback(async (id) => {
    const book = booksRef.current.find(b => b.id === id)
    if (!book) return
    setBooks(prev => prev.map(b => b.id === id ? { ...b, libbyChecking: true } : b))
    try {
      const libby = await checkLibby(book.title, book.authors?.[0])
      update(id, { libby, libbyChecking: false })
    } catch (e) {
      setBooks(prev => prev.map(b => b.id === id ? { ...b, libbyChecking: false } : b))
      setError(`Libby check failed: ${e.message}`)
    }
  }, [update])

  // Look up TV / movie adaptations on Wikidata. Failures are quiet: it's a
  // nice-to-have and gets retried on the next visit.
  const refreshScreen = useCallback(async (id) => {
    const book = booksRef.current.find(b => b.id === id)
    if (!book) return
    setBooks(prev => prev.map(b => b.id === id ? { ...b, screenChecking: true } : b))
    try {
      update(id, { screen: await lookupScreen(book), screenChecking: false })
    } catch (e) {
      console.warn('adaptation lookup failed', book.title, e)
      setBooks(prev => prev.map(b => b.id === id ? { ...b, screenChecking: false } : b))
    }
  }, [update])

  const value = useMemo(() => ({
    books, status, error, saving, setError, unlock, refresh,
    save, saveMany, update, updateMany, remove, refreshLibby, refreshScreen,
  }), [books, status, error, saving, unlock, refresh, save, saveMany, update, updateMany, remove, refreshLibby, refreshScreen])

  return <HubContext.Provider value={value}>{children}</HubContext.Provider>
}

export function useHub() {
  return useContext(HubContext)
}
