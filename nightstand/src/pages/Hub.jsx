import { useState, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useHub } from '../context/HubContext'
import { searchBooks, queryFromShared } from '../api/bookSearch'
import { SHELVES, syncTasks, pendingCount } from '../utils/hubSync'
import { makeIndex, shelfPatch, upNextQueue, renumber, QUEUEABLE } from '../utils/bookModel'
import { screenInfo, screenSortKey, formatScreenDate, needsScreenCheck, SCREEN_STATUSES } from '../utils/screen'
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

  const index = useMemo(() => makeIndex(books), [books])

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
            const have = index.find(r)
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

function ScreenEditor({ book, onSave, onCancel }) {
  const m = book.screenManual || {}
  const auto = screenInfo({ ...book, screenManual: null })
  const [kind, setKind] = useState(m.kind || auto?.kind || 'movie')
  const [status, setStatus] = useState(m.status || (auto ? auto.status : 'development'))
  const [date, setDate] = useState(m.date || auto?.date || '')
  const [title, setTitle] = useState(m.title || '')
  const validDate = !date || /^\d{4}(-\d{2}(-\d{2})?)?$/.test(date.trim())
  return (
    <form
      className="hub-screen-edit"
      onSubmit={e => { e.preventDefault(); if (validDate) onSave({ kind, status, date: date.trim(), title: title.trim() }) }}
    >
      <select value={kind} onChange={e => setKind(e.target.value)} aria-label="Movie or TV">
        <option value="movie">🎬 Movie</option>
        <option value="tv">📺 TV series</option>
      </select>
      <select value={status} onChange={e => setStatus(e.target.value)} aria-label="Status">
        {SCREEN_STATUSES.map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
      <input
        placeholder="Release: 2027, 2027-03, or 2027-03-14"
        value={date} onChange={e => setDate(e.target.value)}
        className={validDate ? '' : 'bad'}
      />
      <input placeholder="Title or studio (optional)" value={title} onChange={e => setTitle(e.target.value)} />
      <div className="hub-screen-edit-actions">
        <button className="btn" type="submit" disabled={!validDate}>Save</button>
        <button className="btn-ghost" type="button" onClick={onCancel}>Cancel</button>
        {book.screenManual && (
          <button className="hub-link" type="button" onClick={() => onSave(null)}>Clear mine</button>
        )}
      </div>
    </form>
  )
}

function ScreenLine({ book, onRefresh, onSaveManual }) {
  const [editing, setEditing] = useState(false)
  const info = screenInfo(book)
  if (editing) {
    return <ScreenEditor book={book} onCancel={() => setEditing(false)} onSave={(m) => { onSaveManual(m); setEditing(false) }} />
  }
  if (book.screenChecking) return <p className="hub-screen hub-muted">Looking for TV / movie adaptations…</p>
  if (!info) {
    return (
      <p className="hub-screen hub-muted">
        {book.screen?.checkedAt ? 'No adaptation found' : <button className="hub-link" onClick={onRefresh}>Check for a TV / movie adaptation</button>}
        {' · '}<button className="hub-link" onClick={() => setEditing(true)}>Add one</button>
      </p>
    )
  }
  const statusLabel = info.status === 'dated'
    ? (info.date ? `out ${formatScreenDate(info.date)}` : 'release date set')
    : info.status === 'released'
      ? `released${info.date ? ` ${formatScreenDate(info.date)}` : ''}`
      : `${SCREEN_STATUSES.find(s => s.value === info.status)?.label.toLowerCase()}${info.date ? ` · expected ${formatScreenDate(info.date)}` : ''}`
  const label = <>{info.kind === 'tv' ? '📺 TV series' : '🎬 Movie'} · {statusLabel}</>
  return (
    <div className="hub-screen">
      {info.url
        ? <a className={`hub-screen-pill${info.upcoming ? ' soon' : ''}`} href={info.url} target="_blank" rel="noopener noreferrer" title={info.title}>{label}</a>
        : <span className={`hub-screen-pill${info.upcoming ? ' soon' : ''}`} title={info.title}>{label}</span>}
      {info.title && info.title.toLowerCase() !== book.title.toLowerCase() && <span className="hub-muted">{info.title}</span>}
      <button className="hub-link" onClick={() => setEditing(true)}>{info.manual ? 'edit' : 'correct'}</button>
    </div>
  )
}

function HubBook({ book, queue, position, onMove }) {
  const { update, updateMany, remove, refreshLibby, refreshScreen } = useHub()
  const queued = book.upNext != null && QUEUEABLE.includes(book.shelf)
  const canQueue = QUEUEABLE.includes(book.shelf)

  const toggleQueue = () => {
    if (queued) updateMany([[book.id, { upNext: null }], ...renumber(queue.filter(b => b.id !== book.id))])
    else update(book.id, { upNext: queue.length + 1 })
  }

  const markSynced = (tasks) => {
    const synced = { ...(book.synced || {}) }
    for (const t of tasks) synced[t.service.key] = t.target
    update(book.id, { synced })
  }

  const setShelf = (shelf) => {
    update(book.id, shelfPatch(book, shelf))
    if (shelf === 'wishlist' && !book.libby) refreshLibby(book.id)
  }

  return (
    <article className="hub-book">
      {position != null && (
        <div className="hub-queue-rank">
          <button onClick={() => onMove(-1)} disabled={position === 1} aria-label="Move up">▲</button>
          <span>{position}</span>
          <button onClick={() => onMove(1)} disabled={position === queue.length} aria-label="Move down">▼</button>
        </div>
      )}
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
        {canQueue && (
          <ScreenLine
            book={book}
            onRefresh={() => refreshScreen(book.id)}
            onSaveManual={(screenManual) => update(book.id, { screenManual })}
          />
        )}
        {book.shelf === 'reading' && <Progress key={book.progress || 0} book={book} onCommit={(progress) => update(book.id, { progress })} />}

        <SyncChips book={book} onMark={markSynced} />

        <div className="hub-book-foot">
          {canQueue && (
            <button className={`hub-pill hub-queue-btn${queued ? ' on' : ''}`} onClick={toggleQueue}>
              {queued ? `Up next #${book.upNext} · remove` : '+ Up next'}
            </button>
          )}
          {position != null && (
            <button className="hub-pill" onClick={() => setShelf('reading')}>Start reading</button>
          )}
          <button
            className="hub-link hub-remove"
            onClick={() => { if (confirm(`Remove "${book.title}" from your hub?`)) remove(book.id) }}
          >
            Remove
          </button>
        </div>
      </div>
    </article>
  )
}

// ── page ───────────────────────────────────────────────────────────────────

export default function Hub() {
  const { books, error, setError, save, saving, refreshLibby, refreshScreen, updateMany } = useHub()
  const [params, setParams] = useSearchParams()
  const [shelf, setShelf] = useState('wishlist')
  const [needsSyncOnly, setNeedsSyncOnly] = useState(false)
  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState('added') // added | screen | title
  const sharedQuery = params.get('q') || params.get('text') || params.get('url') || ''

  const counts = useMemo(() => Object.fromEntries(
    SHELVES.map(s => [s.value, books.filter(b => b.shelf === s.value).length])
  ), [books])
  const queue = useMemo(() => upNextQueue(books), [books])
  const isQueue = !needsSyncOnly && shelf === 'upnext'
  const canSortScreen = isQueue || QUEUEABLE.includes(shelf)
  const totalPending = useMemo(() => books.reduce((n, b) => n + pendingCount(b), 0), [books])

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase()
    const when = (b) => (b.shelf === 'read' || b.shelf === 'dnf')
      ? (b.finishedAt || Date.parse(b.lastDateRead) || 0)
      : (b.updatedAt || 0)
    const match = (b) => !q || `${b.title} ${b.authors?.join(' ')}`.toLowerCase().includes(q)
    if (isQueue) return queue.filter(match)
    const list = books
      .filter(b => needsSyncOnly ? pendingCount(b) > 0 : b.shelf === shelf)
      .filter(match)
    if (sort === 'title' && !needsSyncOnly) return list.sort((a, b) => a.title.localeCompare(b.title))
    if (sort === 'screen' && canSortScreen && !needsSyncOnly) {
      return list.sort((a, b) => screenSortKey(a).localeCompare(screenSortKey(b)) || when(b) - when(a))
    }
    return list.sort((a, b) => when(b) - when(a))
  }, [books, queue, shelf, needsSyncOnly, filter, sort, isQueue, canSortScreen])

  // Look up adaptations for the books on screen (TBR, Wishlist, Up next) that
  // haven't been checked in two weeks: one at a time, gently.
  const [screenTried, setScreenTried] = useState(() => new Set())
  const screenDue = useMemo(
    () => (needsSyncOnly ? [] : shown).filter(b => QUEUEABLE.includes(b.shelf) && !b.screenChecking && needsScreenCheck(b) && !screenTried.has(b.id)),
    [shown, needsSyncOnly, screenTried]
  )
  useEffect(() => {
    const next = screenDue[0]
    if (!next) return
    const t = setTimeout(() => {
      setScreenTried(prev => new Set(prev).add(next.id))
      refreshScreen(next.id)
    }, 1200)
    return () => clearTimeout(t)
  }, [screenDue, refreshScreen])

  const moveInQueue = (id, dir) => {
    const i = queue.findIndex(b => b.id === id)
    const j = i + dir
    if (i < 0 || j < 0 || j >= queue.length) return
    const order = [...queue]
    ;[order[i], order[j]] = [order[j], order[i]]
    updateMany(renumber(order))
  }

  const libbyUnchecked = books.filter(b => b.shelf === 'wishlist' && !b.libby && !b.libbyChecking)
  const checkAllLibby = () => libbyUnchecked.forEach((b, i) => setTimeout(() => refreshLibby(b.id), i * 800))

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
          {books.length} books{saving ? ' · saving…' : ''} · {totalPending > 0
            ? <button className="hub-link" onClick={() => setNeedsSyncOnly(true)}>{totalPending} sync task{totalPending === 1 ? '' : 's'} waiting</button>
            : 'Everything is in sync.'}
        </p>
      </div>

      {error && (
        <p className="hub-error hub-banner">{error} <button className="hub-link" onClick={() => setError(null)}>dismiss</button></p>
      )}

      <AddBook books={books} onAdd={add} initialQuery={sharedQuery} />

      <div className="library-tabs hub-tabs">
        <button
          className={`library-tab${isQueue ? ' active' : ''}`}
          onClick={() => { setShelf('upnext'); setNeedsSyncOnly(false) }}
        >
          Up next <span>{queue.length}</span>
        </button>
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

      <div className="hub-list-tools">
        <input
          className="hub-input hub-filter"
          placeholder={`Filter ${needsSyncOnly ? 'books needing sync' : isQueue ? 'Up next' : SHELVES.find(s => s.value === shelf)?.label}…`}
          value={filter}
          onChange={e => setFilter(e.target.value)}
        />
        {!needsSyncOnly && !isQueue && (
          <select className="hub-shelf-select" value={sort} onChange={e => setSort(e.target.value)} aria-label="Sort">
            <option value="added">Recently added</option>
            {canSortScreen && <option value="screen">Adaptation coming soonest</option>}
            <option value="title">Title A–Z</option>
          </select>
        )}
        {screenDue.length > 0 && <span className="hub-muted">Checking adaptations… {screenDue.length} left</span>}
        {!needsSyncOnly && shelf === 'wishlist' && libbyUnchecked.length > 0 && (
          <button className="hub-link" onClick={checkAllLibby}>Check Libby for {libbyUnchecked.length}</button>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="hub-muted hub-none">{needsSyncOnly
          ? 'Nothing to sync. 🎉'
          : isQueue
            ? 'Nothing queued. Tap "+ Up next" on any Owned · TBR or Wishlist book to line it up.'
            : 'Nothing on this shelf yet.'}</p>
      ) : (
        <div className="hub-list">
          {shown.map(b => (
            <HubBook
              key={b.id}
              book={b}
              queue={queue}
              position={isQueue ? queue.indexOf(b) + 1 : null}
              onMove={(dir) => moveInQueue(b.id, dir)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
