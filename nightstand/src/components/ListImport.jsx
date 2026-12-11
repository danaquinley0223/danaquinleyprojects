import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useHub } from '../context/HubContext'
import { parseBookList, resolveList, planListImport, buildListImport } from '../utils/listImport'
import { SHELVES } from '../utils/hubSync'
import CoverImage from './CoverImage'

const shelfLabel = (v) => SHELVES.find(s => s.value === v)?.label || v

function Row({ r, onToggle }) {
  const shown = r.existing || r.book
  return (
    <label className={`list-import-row${r.action === 'skip' ? ' skip' : ''}`}>
      {r.action !== 'skip' && <input type="checkbox" checked={r.include} onChange={onToggle} />}
      <div className="list-import-cover"><CoverImage book={shown} /></div>
      <div className="list-import-info">
        <p className="hub-result-title">{shown.title}</p>
        <p className="hub-muted">
          {shown.authors?.join(', ') || 'Unknown author'}
          {' · '}
          {r.action === 'add' && <>→ {shelfLabel(r.shelf)}{!r.found && ' · not found in book search, added as pasted'}</>}
          {r.action === 'move' && <>{shelfLabel(r.existing.shelf)} → {shelfLabel(r.shelf)}</>}
          {r.action === 'skip' && (r.existing && r.why === 'already in your hub' ? `on your ${shelfLabel(r.existing.shelf)}` : r.why)}
          {r.entry.note && r.action !== 'skip' && ` · ${r.entry.note}`}
        </p>
        {r.found && !r.existing && r.book.title.toLowerCase() !== r.entry.title.toLowerCase() && (
          <p className="hub-muted list-import-typed">You pasted: {r.entry.line}</p>
        )}
      </div>
    </label>
  )
}

// Paste a Kobo library page (or any list of books) → look up → review → add.
export default function ListImport() {
  const { books, saveMany, saving } = useHub()
  const [text, setText] = useState('')
  const [shelf, setShelf] = useState('owned')
  const [checklist, setChecklist] = useState(false)
  const [progress, setProgress] = useState(null)
  const [rows, setRows] = useState(null)       // planned rows with `include`
  const [format, setFormat] = useState(null)
  const [done, setDone] = useState(null)

  const parsed = parseBookList(text)
  const { entries } = parsed

  const lookUp = async () => {
    setDone(null)
    setFormat(parsed.format)
    setProgress({ done: 0, total: entries.length })
    const resolved = await resolveList(entries, books, (d, total) => setProgress({ done: d, total }))
    setProgress(null)
    setRows(planListImport(books, resolved, shelf).map(r => ({ ...r, include: r.action !== 'skip' })))
  }

  const toggle = (row) => setRows(rs => rs.map(r => r === row ? { ...r, include: !r.include } : r))

  const confirm = () => {
    // re-plan against the latest hub in case a phone add landed meanwhile
    const fresh = planListImport(books, rows, shelf).map((r, i) => ({ ...r, include: rows[i].include }))
    saveMany(buildListImport(fresh, { checklist, source: format === 'kobo' ? 'kobo' : 'list' }))
    setDone({
      added: fresh.filter(r => r.include && r.action === 'add').length,
      moved: fresh.filter(r => r.include && r.action === 'move').length,
    })
    setRows(null)
    setText('')
  }

  const group = (action) => rows?.filter(r => r.action === action) || []
  const adds = group('add'), moves = group('move'), skips = group('skip')
  const picked = [...adds, ...moves].filter(r => r.include).length
  const byShelf = (list) => Object.entries(list.reduce((m, r) => ({ ...m, [r.shelf]: (m[r.shelf] || 0) + 1 }), {}))
    .map(([s, n]) => `${n} → ${shelfLabel(s)}`).join(' · ')
  const koboPreview = parsed.format === 'kobo' && entries.length > 0 && byShelf(entries.filter(e => e.shelf).map(e => ({ shelf: e.shelf })))

  return (
    <section className="panel list-import">
      <h2>Paste your Kobo library (or any list)</h2>
      <p className="page-sub">
        Copy the pages of kobo.com → My Books and paste them in, all at once is fine. Unread books go to
        Owned · TBR and Finished ones to Finished; books already in your hub are skipped. A plain list works too:
        one book per line, like <code>Title by Author</code>.
      </p>

      {!rows && (
        <>
          <textarea
            className="hub-input list-import-text"
            rows={8}
            placeholder={'Paste Kobo\'s My Books pages here, or a list:\nProject Hail Mary by Andy Weir\nThe Housemaid — Freida McFadden'}
            value={text}
            onChange={e => setText(e.target.value)}
            disabled={!!progress}
          />
          <div className="list-import-opts">
            {parsed.format === 'kobo' ? (
              entries.length > 0 && <span>Kobo library: {entries.length} books ({koboPreview})</span>
            ) : (
              <label>
                Add to{' '}
                <select className="hub-shelf-select" value={shelf} onChange={e => setShelf(e.target.value)}>
                  {SHELVES.filter(s => s.value !== 'reading').map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </label>
            )}
            <label className="list-import-check">
              <input type="checkbox" checked={checklist} onChange={e => setChecklist(e.target.checked)} />
              Add StoryGraph / Margins / Must Read tasks to the sync checklist
            </label>
          </div>
          <div className="import-preview-actions">
            <button className="btn" onClick={lookUp} disabled={!entries.length || !!progress}>
              {progress ? `Looking up ${progress.done}/${progress.total}…` : `Look up ${entries.length || ''} book${entries.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </>
      )}

      {rows && (
        <>
          <ul className="import-preview-list">
            {adds.length > 0 && <li><strong>{adds.length}</strong> new: {byShelf(adds)}</li>}
            {moves.length > 0 && <li><strong>{moves.length}</strong> already in your hub, moving forward: {byShelf(moves)}</li>}
            {skips.length > 0 && <li><strong>{skips.length}</strong> skipped (already in your hub, not bought, or listed twice)</li>}
          </ul>

          {adds.length > 0 && <h3 className="list-import-h">To add</h3>}
          <div className="list-import-rows">
            {adds.map((r, i) => <Row key={`a${i}`} r={r} onToggle={() => toggle(r)} />)}
          </div>
          {moves.length > 0 && <h3 className="list-import-h">To move</h3>}
          <div className="list-import-rows">
            {moves.map((r, i) => <Row key={`m${i}`} r={r} onToggle={() => toggle(r)} />)}
          </div>
          {skips.length > 0 && (
            <details className="list-import-skipped">
              <summary>Skipped ({skips.length})</summary>
              <div className="list-import-rows">
                {skips.map((r, i) => <Row key={`s${i}`} r={r} />)}
              </div>
            </details>
          )}

          <div className="import-preview-actions">
            <button className="btn" onClick={confirm} disabled={!picked}>{picked ? `Add ${picked}` : 'Nothing to add'}</button>
            <button className="btn-ghost" onClick={() => setRows(null)}>Back</button>
          </div>
        </>
      )}

      {done && (
        <div className="import-result">
          <strong>{done.added}</strong> added · <strong>{done.moved}</strong> moved{saving ? ' · saving…' : ' · saved'}
          {' '}· <Link to="/hub">Open your hub →</Link>
        </div>
      )}
    </section>
  )
}
