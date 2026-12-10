import { useState, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useHub } from '../context/HubContext'
import { searchBooks, queryFromShared } from '../api/bookSearch'
import { SHELVES, syncTasks, pendingCount } from '../utils/hubSync'
import CoverImage from '../components/CoverImage'
import './Hub.css'

// ── helpers ────────────────────────────────────────────────────────────────

function ago(ts) {
  if (!ts) return ''
  const mins = Math.round((Date.now() - ts) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 36) return `${hrs}h ago`
  return `${Math.round(hrs / 24)}d ago`
}

function waitText(days) {
  if (days == null) return 'wait unknown'
  if (days <= 14) return `~${days} day${days === 1 ? '' : 's'}`
  return `~${Math.round(days / 7)} weeks`
}

// ── key gate ───────────────────────────────────────────────────────────────

function KeyGate({ onUnlock, error }) {
  const [key, setKey] = useState('')
  return (
    <form className="panel hub-gate" onSubmit={e => { e.preventDefault(); if (key.trim()) onUnlock(key) }}>
      <p className="hub-gate-icon">&#128273;</p>
      <h2>Enter your hub key</h2>
      <p className="hub-muted">Your hub syncs across devices, so it's locked with a private key. You only enter it once per device.</p>
      <input
        className="hub-input"
        type="password"
        autoComplete="current-password"
        placeholder="Hub key"
        value={key}
        onChange={e => setKey(e.target.value)}
      />
      {error && <p className="hub-error">{error}</p>}
      <button className="btn" type="submit">Unlock</button>
    </form>
  )
}

// ── add a book ─────────────────────────────────────────────────────────────

function AddBook({ books, onAdd, initialQuery }) {
  const [query, setQuery] = useState(initialQuery || '')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  const inputRef = useRef(null)
  const ran = useRef(false)

  const run = async (raw) => {
    const q = queryFromShared(raw)
    if (!q) {
      setQuery('')
      setErr("That link doesn't include the book's title. Type the title instead.")
      return
    }
    setQuery(q)
    setBusy(true); setErr(null)
    try { setResults(await searchBooks(q)) }
    catch (e) { setErr(e.message); setResults([]) }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (initialQuery && !ran.current) { ran.current = true; run(initialQuery) }
  }, [initialQuery])

  const existing = useMemo(() => new Map(books.map(b => [b.id, b])), [books])

  return (
    <section className="panel hub-add">
      <form onSubmit={e => { e.preventDefault(); run(query) }} className="hub-add-form">
        <input
          ref={inputRef}
          className="hub-input"
          placeholder="Add a book: title, author, ISBN, or a pasted link…"
          value={query}
          onChange={e => setQuery(e.target.value)}
          enterKeyHint="search"
        />
        <button className="btn" type="submit" disabled={busy || !query.trim()}>{busy ? 'Searching…' : 'Search'}</button>
      </form>

      {err && <p className="hub-error">{err}</p>}

      {results && (
        <div className="hub-results">
          {results.length === 0 && !busy && <p className="hub-muted">No matches. Try the title plus the author's last name.</p>}
          {results.map(r => {
            const have = existing.get(r.id)
            return (
              <div key={r.id} className="hub-result">
                <div className="hub-result-cover"><CoverImage book={r} /></div>
                <div className="hub-result-info">
                  <p className="hub-result-title">{r.title}</p>
                  <p className="hub-muted">{r.authors.join(', ')}{r.publishedDate ? ` · ${r.publishedDate}` : ''}</p>
                  {have ? (
                    <p className="hub-result-have">Already on your {SHELVES.find(s => s.value === have.shelf)?.label}</p>
                  ) : (
                    <div className="hub-result-actions">
                      {SHELVES.filter(s => s.value !== 'read').map(s => (
                        <button key={s.value} className="hub-pill" onClick={() => { onAdd(r, s.value); setResults(null); setQuery('') }}>
                          + {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )
          })}
          <button className="hub-link" onClick={() => { setResults(null); setQuery(''); inputRef.current?.focus() }}>Clear results</button>
        </div>
      )}
    </section>
  )
}

// ── one book ───────────────────────────────────────────────────────────────

function LibbyLine({ book, onRefresh }) {
  const l = book.libby
  if (book.libbyChecking) return <p className="hub-libby hub-muted">Checking Libby…</p>
  if (!l) return (
    <p className="hub-libby"><button className="hub-link" onClick={onRefresh}>Check Libby availability</button></p>
  )
  const fmt = (label, icon, x) => x && (
    <a className={`hub-libby-pill ${x.available ? 'now' : ''}`} href={x.url} target="_blank" rel="noopener noreferrer">
      {icon} {label}: {x.available
        ? `available now${x.availableCopies > 1 ? ` (${x.availableCopies} copies)` : ''}`
        : `${waitText(x.waitDays)} · ${x.holds} hold${x.holds === 1 ? '' : 's'} on ${x.copies} cop${x.copies === 1 ? 'y' : 'ies'}`}
    </a>
  )
  return (
    <div className="hub-libby">
      {!l.ebook && !l.audiobook
        ? <span className="hub-muted">Not in Sacramento PL's Libby catalog.</span>
        : <>{fmt('Ebook', '📖', l.ebook)}{fmt('Audio', '🎧', l.audiobook)}</>}
      <button className="hub-link" onClick={onRefresh} title="Re-check Libby">↻ {ago(l.checkedAt)}</button>
    </div>
  )
}

function Progress({ book, onCommit }) {
  const [pct, setPct] = useState(book.progress || 0)
  const pages = book.pageCount
  const commit = (v) => {
    const n = Math.max(0, Math.min(100, Math.round(Number(v) || 0)))
    setPct(n)
    if (n !== (book.progress || 0)) onCommit(n)
  }
  return (
    <div className="hub-progress">
      <div className="hub-progress-bar"><span style={{ width: `${pct}%` }} /></div>
      <label className="hub-progress-input">
        <input
          type="number" min="0" max="100" inputMode="numeric"
          value={pct}
          onChange={e => setPct(e.target.value)}
          onBlur={e => commit(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
        />%
      </label>
      {pages && (
        <label className="hub-progress-input">
          p.
          <input
            type="number" min="0" max={pages} inputMode="numeric"
            value={Math.round((pct / 100) * pages)}
            onChange={e => setPct(Math.round((Number(e.target.value) / pages) * 100))}
            onBlur={() => commit(pct)}
            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
          />
          / {pages}
        </label>
      )}
    </div>
  )
}

function SyncChips({ book, onMark }) {
  const tasks = syncTasks(book)
  if (!tasks.length) return null
  const open = async (t) => {
    if (t.service.copyTitle) {
      try { await navigator.clipboard.writeText(book.title) } catch { /* clipboard blocked */ }
    }
    window.open(t.service.url(book), '_blank', 'noopener')
  }
  return (
    <div className="hub-sync">
      {tasks.map(t => t.done ? (
        <span key={t.service.key} className="hub-chip done">✓ {t.service.name}</span>
      ) : (
        <span key={t.service.key} className="hub-chip pending">
          <button className="hub-chip-open" onClick={() => open(t)} title={t.service.copyTitle ? 'Opens the app and copies the title' : `Search on ${t.service.name}`}>
            {t.service.name}: {t.label} ↗
          </button>
          <button className="hub-chip-done" onClick={() => onMark([t])} title="Mark done">✓</button>
        </span>
      ))}
      {tasks.filter(t => !t.done).length > 1 && (
        <button className="hub-link" onClick={() => onMark(tasks.filter(t => !t.done))}>Mark all done</button>
      )}
    </div>
  )
}

function HubBook({ book }) {
  const { update, remove, refreshLibby } = useHub()

  const markSynced = (tasks) => {
    const synced = { ...(book.synced || {}) }
    for (const t of tasks) synced[t.service.key] = t.target
    update(book.id, { synced })
  }

  const setShelf = (shelf) => {
    const patch = { shelf }
    if (shelf === 'reading' && !book.startedAt) patch.startedAt = Date.now()
    if (shelf === 'read') { patch.progress = 100; patch.finishedAt = Date.now() }
    update(book.id, patch)
    if (shelf === 'wishlist' && !book.libby) refreshLibby(book.id)
  }

  return (
    <article className="hub-book">
      <div className="hub-book-cover"><CoverImage book={book} /></div>
      <div className="hub-book-body">
        <div className="hub-book-head">
          <div>
            <h3 className="hub-book-title">{book.title}</h3>
            <p className="hub-muted">{book.authors?.join(', ')}</p>
          </div>
          <select className="hub-shelf-select" value={book.shelf} onChange={e => setShelf(e.target.value)} aria-label="Shelf">
            {SHELVES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </div>

        {book.shelf === 'wishlist' && <LibbyLine book={book} onRefresh={() => refreshLibby(book.id)} />}
        {book.shelf === 'reading' && <Progress key={book.progress || 0} book={book} onCommit={(progress) => update(book.id, { progress })} />}

        <SyncChips book={book} onMark={markSynced} />

        <button
          className="hub-link hub-remove"
          onClick={() => { if (confirm(`Remove "${book.title}" from your hub?`)) remove(book.id) }}
        >
          Remove
        </button>
      </div>
    </article>
  )
}

// ── page ───────────────────────────────────────────────────────────────────

export default function Hub() {
  const { books, status, error, setError, unlock, save, refreshLibby } = useHub()
  const [params, setParams] = useSearchParams()
  const [shelf, setShelf] = useState('wishlist')
  const [needsSyncOnly, setNeedsSyncOnly] = useState(false)
  const sharedQuery = params.get('q') || params.get('text') || params.get('url') || ''

  const counts = useMemo(() => Object.fromEntries(
    SHELVES.map(s => [s.value, books.filter(b => b.shelf === s.value).length])
  ), [books])
  const totalPending = useMemo(() => books.reduce((n, b) => n + pendingCount(b), 0), [books])

  const shown = useMemo(() => books
    .filter(b => needsSyncOnly ? pendingCount(b) > 0 : b.shelf === shelf)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
  [books, shelf, needsSyncOnly])

  if (status === 'needs-key') return <KeyGate onUnlock={unlock} error={error} />
  if (status === 'loading') return <div className="spinner" style={{ marginTop: 60 }} />
  if (status === 'error') return (
    <div className="empty">
      <p className="empty-title">Couldn't reach your hub</p>
      <p>{error}</p>
    </div>
  )

  const add = async (result, shelfValue) => {
    if (sharedQuery) setParams({}, { replace: true })
    const now = Date.now()
    const book = {
      ...result,
      shelf: shelfValue,
      progress: 0,
      addedAt: now,
      startedAt: shelfValue === 'reading' ? now : null,
      synced: {},
    }
    setShelf(shelfValue)
    setNeedsSyncOnly(false)
    await save(book)
    if (shelfValue === 'wishlist') refreshLibby(book.id)
  }

  return (
    <div className="hub">
      <div className="page-head">
        <h1 className="page-title">Reading hub</h1>
        <p className="page-sub">
          One place to add books. {totalPending > 0
            ? <button className="hub-link" onClick={() => setNeedsSyncOnly(true)}>{totalPending} sync task{totalPending === 1 ? '' : 's'} waiting</button>
            : 'Everything is in sync.'}
        </p>
      </div>

      {error && (
        <p className="hub-error hub-banner">{error} <button className="hub-link" onClick={() => setError(null)}>dismiss</button></p>
      )}

      <AddBook books={books} onAdd={add} initialQuery={sharedQuery} />

      <div className="library-tabs hub-tabs">
        {SHELVES.map(s => (
          <button
            key={s.value}
            className={`library-tab${!needsSyncOnly && shelf === s.value ? ' active' : ''}`}
            onClick={() => { setShelf(s.value); setNeedsSyncOnly(false) }}
          >
            {s.label} <span>{counts[s.value]}</span>
          </button>
        ))}
        <button
          className={`library-tab${needsSyncOnly ? ' active' : ''}`}
          onClick={() => setNeedsSyncOnly(v => !v)}
        >
          Needs sync <span>{books.filter(b => pendingCount(b) > 0).length}</span>
        </button>
      </div>

      {shown.length === 0 ? (
        <p className="hub-muted hub-none">{needsSyncOnly ? 'Nothing to sync. 🎉' : 'Nothing on this shelf yet.'}</p>
      ) : (
        <div className="hub-list">
          {shown.map(b => <HubBook key={b.id} book={b} />)}
        </div>
      )}
    </div>
  )
}
