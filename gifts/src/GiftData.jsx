import { createContext, useContext, useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { loadState, saveState, getToken, setToken, clearToken, AuthError } from './api'
import { emptyDoc, uid } from './model'

// Whole-document sync (one user, a few hundred gifts at most): local edits apply
// immediately, are cached in localStorage, and saved ~1s later. Polls for
// changes from other devices while visible.
const Ctx = createContext(null)
const CACHE = 'gifts-cache'
const POLL_MS = 30_000

function loadCache() {
  try { return JSON.parse(localStorage.getItem(CACHE)) || emptyDoc() }
  catch { return emptyDoc() }
}

export function GiftDataProvider({ children }) {
  const [doc, setDoc] = useState(loadCache)
  const [status, setStatus] = useState(getToken() ? 'loading' : 'needs-key') // loading | ready | saving | offline | needs-key
  const [error, setError] = useState(null)
  const docRef = useRef(doc)
  const dirty = useRef(false)
  const timer = useRef(null)

  const apply = useCallback((next) => {
    docRef.current = next
    setDoc(next)
    localStorage.setItem(CACHE, JSON.stringify(next))
  }, [])

  const handleError = useCallback((e) => {
    if (e instanceof AuthError) { clearToken(); setStatus('needs-key'); setError(e.message) }
    else setError(e.message)
  }, [])

  const save = useCallback(async () => {
    timer.current = null
    if (!dirty.current) return
    dirty.current = false
    setStatus('saving')
    try {
      const res = await saveState(docRef.current)
      if (res === null) { dirty.current = true; setStatus('offline'); return }
      if (res.conflict) {
        // another device saved first: keep theirs, re-apply nothing (rare for one user)
        apply(res.state)
        setError('Another device saved changes at the same time. Showing the latest version.')
      } else {
        docRef.current = { ...docRef.current, rev: res.rev }
        localStorage.setItem(CACHE, JSON.stringify(docRef.current))
      }
      setStatus(dirty.current ? 'saving' : 'ready')
    } catch (e) {
      dirty.current = true
      handleError(e)
    }
  }, [apply, handleError])

  const load = useCallback(async () => {
    if (!getToken()) { setStatus('needs-key'); return }
    if (dirty.current || timer.current) return
    try {
      const res = await loadState()
      if (res === null) { setStatus(s => s === 'loading' ? 'offline' : s); return }
      if (res.recipients && !dirty.current) apply(res)
      setStatus('ready')
    } catch (e) {
      handleError(e)
    }
  }, [apply, handleError])

  useEffect(() => {
    // initial load + polling an external store
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load()
    const tick = () => { if (document.visibilityState === 'visible') load() }
    const id = setInterval(tick, POLL_MS)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick) }
  }, [load])

  const mutate = useCallback((fn) => {
    apply({ ...fn(docRef.current), updatedAt: Date.now() })
    dirty.current = true
    clearTimeout(timer.current)
    timer.current = setTimeout(save, 900)
  }, [apply, save])

  const unlock = useCallback(async (key) => {
    setToken(key)
    setError(null)
    setStatus('loading')
    await load()
  }, [load])

  // ── actions ──────────────────────────────────────────────────────────────
  const actions = useMemo(() => ({
    addRecipient: (r) => {
      const id = uid()
      mutate(d => ({ ...d, recipients: [...d.recipients, { id, budget: null, note: '', ...r }] }))
      return id
    },
    updateRecipient: (id, patch) =>
      mutate(d => ({ ...d, recipients: d.recipients.map(r => r.id === id ? { ...r, ...patch } : r) })),
    // Deleting a person keeps their bought gifts in "On hand" rather than losing them.
    removeRecipient: (id) =>
      mutate(d => ({
        ...d,
        recipients: d.recipients.filter(r => r.id !== id),
        gifts: d.gifts
          .filter(g => !(g.recipientId === id && g.status === 'idea'))
          .map(g => g.recipientId === id ? { ...g, recipientId: null } : g),
      })),
    addGift: (g) =>
      mutate(d => ({
        ...d,
        gifts: [...d.gifts, { id: uid(), price: null, link: '', note: '', wrapped: false, season: null, createdAt: Date.now(), ...g }],
      })),
    updateGift: (id, patch) =>
      mutate(d => ({ ...d, gifts: d.gifts.map(g => g.id === id ? { ...g, ...patch } : g) })),
    removeGift: (id) =>
      mutate(d => ({ ...d, gifts: d.gifts.filter(g => g.id !== id) })),
  }), [mutate])

  const value = useMemo(() => ({ doc, status, error, setError, unlock, ...actions }),
    [doc, status, error, unlock, actions])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useGifts() {
  return useContext(Ctx)
}
