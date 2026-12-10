import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useHub } from '../context/HubContext'
import { parseBookList, resolveList, planListImport, buildListImport } from '../utils/listImport'
import { SHELVES } from '../utils/hubSync'
import CoverImage from './CoverImage'

const shelfLabel = (v) => SHELVES.find(s => s.value === v)?.label || v

// Paste a list of books (e.g. Kobo purchases) → look each up → review → add.
export default function ListImport() {
  const { books, saveMany, saving } = useHub()
  const [text, setText] = useState('')
  const [shelf, setShelf] = useState('owned')
  const [checklist, setChecklist] = useState(false)
  const [progress, setProgress] = useState(null)
  const [rows, setRows] = useState(null)       // planned rows with `include`
  const [done, setDone] = useState(null)

  const entries = parseBookList(text)

  const lookUp = async () => {
    setDone(null)
    setProgress({ done: 0, total: entries.length })
    const resolved = await resolveList(entries, (d, total) => setProgress({ done: d, total }))
    setProgress(null)
    setRows(planListImport(books, resolved, shelf).map(r => ({ ...r, include: r.action !== 'skip' })))
  }

  const toggle = (i) => setRows(rs => rs.map((r, j) => j === i ? { ...r, include: !r.include } : r))

  const confirm = () => {
    // re-plan against the latest hub in case a phone add landed meanwhile
    const fresh = planListImport(books, rows, shelf).map((r, i) => ({ ...r, include: rows[i].include }))
    const list = buildListImport(fresh, shelf, { checklist, source: 'kobo' })
    saveMany(list)
    setDone({
      added: fresh.filter(r => r.include && r.action === 'add').length,
      moved: fresh.filter(r => r.include && r.action === 'move').length,
    })
    setRows(null)
    setText('')
  }

  const picked = rows?.filter(r => r.include && r.action !== 'skip').length || 0
  const counts = rows && {
    add: rows.filter(r => r.action === 'add').length,
    move: rows.filter(r => r.action === 'move').length,
    skip: rows.filter(r => r.action === 'skip').length,
    notFound: rows.filter(r => !r.found).length,
  }

  return (
    <section className="panel list-import">
      <h2>Paste a list (Kobo purchases)</h2>
      <p className="page-sub">
        One book per line: <code>Title by Author</code>, <code>Title — Author</code>, or just the title.
        Each one is looked up for its cover and details before anything is added.
      </p>

      {!rows && (
        <>
          <textarea
            className="hub-input list-import-text"
            rows={8}
            placeholder={'Project Hail Mary by Andy Weir\nThe Housemaid — Freida McFadden\nYellowface'}
            value={text}
            onChange={e => setText(e.target.value)}
            disabled={!!progress}
          />
          <div className="list-import-opts">
            <label>
              Add to{' '}
              <select className="hub-shelf-select" value={shelf} onChange={e => setShelf(e.target.value)}>
                {SHELVES.filter(s => s.value !== 'reading').map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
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
            {counts.add > 0 && <li><strong>{counts.add}</strong> new → {shelfLabel(shelf)}</li>}
            {counts.move > 0 && <li><strong>{counts.move}</strong> already in your hub, will move to {shelfLabel(shelf)}</li>}
            {counts.skip > 0 && <li><strong>{counts.skip}</strong> already there or further along (skipped)</li>}
            {counts.notFound > 0 && <li><strong>{counts.notFound}</strong> not found in the book search; they'll be added as typed, without covers</li>}
          </ul>
          <div className="list-import-rows">
            {rows.map((r, i) => (
              <label key={i} className={`list-import-row${r.action === 'skip' ? ' skip' : ''}`}>
                <input type="checkbox" checked={r.include} disabled={r.action === 'skip'} onChange={() => toggle(i)} />
                <div className="list-import-cover"><CoverImage book={r.existing || r.book} /></div>
                <div className="list-import-info">
                  <p className="hub-result-title">{(r.existing || r.book).title}</p>
                  <p className="hub-muted">
                    {(r.existing || r.book).authors?.join(', ') || 'Unknown author'}
                    {' · '}
                    {r.action === 'add' && (r.found ? 'new' : 'new · not found, added as typed')}
                    {r.action === 'move' && `move from ${shelfLabel(r.existing.shelf)}`}
                    {r.action === 'skip' && (r.dupe ? 'listed twice' : `already on ${shelfLabel(r.existing.shelf)}`)}
                  </p>
                  {r.found && r.book.title.toLowerCase() !== r.entry.title.toLowerCase() && (
                    <p className="hub-muted list-import-typed">You pasted: {r.entry.line}</p>
                  )}
                </div>
              </label>
            ))}
          </div>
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

      <details className="import-help">
        <summary>Getting your Kobo purchases</summary>
        <ol>
          <li>On a computer, sign in at kobo.com and open <em>My Books</em> (your library).</li>
          <li>Scroll to the bottom so every book loads, select the list, copy, and paste it above. Extra lines like "Read now" are ignored.</li>
          <li>Or send screenshots of the list to Claude and ask for it as "Title by Author" lines.</li>
        </ol>
      </details>
    </section>
  )
}
