import { useState, useRef, useCallback, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useHub } from '../context/HubContext'
import { parseStoryGraphCsv } from '../utils/storygraphImport'
import { planStoryGraphImport, legacyBooks, LEGACY_KEY } from '../utils/bookModel'
import { SHELVES } from '../utils/hubSync'
import { enrichLibrary } from '../utils/enrich'
import ListImport from '../components/ListImport'
import './Import.css'

const shelfLabel = (v) => SHELVES.find(s => s.value === v)?.label || v

export default function Import() {
  const { books, saveMany, update, refreshLibby, saving } = useHub()
  const [dragging, setDragging] = useState(false)
  const [plan, setPlan] = useState(null)       // { plan, source: 'file' | 'browser', rows }
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(null) // { done, total }
  const fileInput = useRef(null)
  const [legacy, setLegacy] = useState(legacyBooks)

  const runEnrichment = useCallback(async (list) => {
    const pending = list.filter(b => !b.enriched)
    if (!pending.length) return
    setProgress({ done: 0, total: pending.length })
    await enrichLibrary(pending, update, (done, total) => setProgress({ done, total }))
    setProgress(null)
  }, [update])

  const preview = useCallback((rows, source) => {
    setResult(null)
    setPlan({ plan: planStoryGraphImport(books, rows), source, rows })
  }, [books])

  const handleFile = useCallback(async (file) => {
    setError('')
    setResult(null)
    if (!file || !/\.csv$/i.test(file.name)) {
      setError('Please choose a .csv file exported from The StoryGraph.')
      return
    }
    try {
      const rows = await parseStoryGraphCsv(file)
      if (!rows.length) {
        setError('No books found in that file. Is it the StoryGraph library export?')
        return
      }
      preview(rows, 'file')
    } catch (e) {
      setError(`Could not read that file: ${e.message}`)
    }
  }, [preview])

  const confirmImport = () => {
    // re-plan against the latest books in case something synced meanwhile
    const fresh = planStoryGraphImport(books, plan.rows)
    saveMany(fresh.books)
    setResult({ ...fresh.counts, total: plan.rows.length })
    if (plan.source === 'browser') {
      localStorage.removeItem(LEGACY_KEY)
      setLegacy([])
    }
    setPlan(null)
    fresh.newWishlist.forEach((id, i) => setTimeout(() => refreshLibby(id), 1500 + i * 800))
    runEnrichment(fresh.books)
  }

  const onDrop = useCallback((e) => {
    e.preventDefault()
    setDragging(false)
    handleFile(e.dataTransfer.files?.[0])
  }, [handleFile])

  const unenriched = useMemo(() => books.filter(b => !b.enriched && b.source === 'storygraph'), [books])

  return (
    <div className="import">
      <div className="page-head">
        <h1 className="page-title">Import</h1>
        <p className="page-sub">Bring your StoryGraph library or a list of books (like your Kobo purchases) into your hub. Re-import any time; it only adds and updates.</p>
      </div>

      {legacy.length > 0 && !plan && (
        <div className="panel import-legacy">
          <div>
            <strong>{legacy.length} books</strong> from an earlier import are saved only in this browser.
            Move them into your hub so they sync everywhere?
          </div>
          <button className="btn" onClick={() => preview(legacy, 'browser')}>Review &amp; move</button>
        </div>
      )}

      {!plan && (
        <div
          className={`dropzone${dragging ? ' dragging' : ''}`}
          onDragOver={e => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInput.current?.click()}
        >
          <span className="dropzone-icon">&#128214;</span>
          <p className="dropzone-title">Drop your StoryGraph CSV here</p>
          <p className="dropzone-sub">or click to choose a file</p>
          <input
            ref={fileInput}
            type="file"
            accept=".csv"
            hidden
            onChange={e => { handleFile(e.target.files?.[0]); e.target.value = '' }}
          />
        </div>
      )}

      {error && <p className="import-error">{error}</p>}

      {plan && (
        <div className="panel import-preview">
          <h2>Ready to import {plan.rows.length} books</h2>
          <ul className="import-preview-list">
            {plan.plan.counts.added > 0 && (
              <li>
                <strong>{plan.plan.counts.added}</strong> new:{' '}
                {Object.entries(plan.plan.shelves).map(([s, n]) => `${n} ${shelfLabel(s)}`).join(' · ')}
              </li>
            )}
            {plan.plan.counts.updated > 0 && <li><strong>{plan.plan.counts.updated}</strong> already in your hub, will be updated</li>}
            {plan.plan.counts.unchanged > 0 && <li><strong>{plan.plan.counts.unchanged}</strong> already up to date</li>}
          </ul>
          <p className="import-preview-note">
            To-read books marked <em>Owned</em> go to Owned · TBR; the rest go to Wishlist and get a Libby check.
            New books count as already synced everywhere, so you won't get a checklist entry for each one.
            Books already in your hub only move forward (e.g. to Finished), never back.
          </p>
          <div className="import-preview-actions">
            <button className="btn" onClick={confirmImport} disabled={!plan.plan.books.length}>
              {plan.plan.books.length ? `Import ${plan.plan.books.length}` : 'Nothing to import'}
            </button>
            <button className="btn-ghost" onClick={() => setPlan(null)}>Cancel</button>
          </div>
        </div>
      )}

      {result && (
        <div className="import-result">
          <strong>{result.added}</strong> added · <strong>{result.updated}</strong> updated
          {' '}· {result.unchanged} unchanged{saving ? ' · saving…' : ' · saved'}
          {' '}· <Link to="/hub">Open your hub →</Link>
        </div>
      )}

      {progress && (
        <div className="import-progress">
          <div className="import-progress-bar">
            <div style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 100}%` }} />
          </div>
          <span>Fetching covers &amp; details… {progress.done}/{progress.total}</span>
        </div>
      )}

      <details className="import-help">
        <summary>How to export from The StoryGraph</summary>
        <ol>
          <li>Open The StoryGraph on the web and go to <em>Manage Account</em>.</li>
          <li>Scroll to <em>Manage Your Data → Export StoryGraph Library</em> and request the export.</li>
          <li>Download the emailed <code>.csv</code> and drop it above.</li>
        </ol>
      </details>

      <ListImport />

      {books.length > 0 && (
        <div className="import-status panel">
          <div>
            <strong>{books.length}</strong> books in your hub
            {unenriched.length > 0 && <span className="import-status-sub"> · {unenriched.length} missing covers/details</span>}
          </div>
          {unenriched.length > 0 && !progress && (
            <button className="btn-ghost" onClick={() => runEnrichment(unenriched)}>Fetch details for {unenriched.length}</button>
          )}
        </div>
      )}
    </div>
  )
}
