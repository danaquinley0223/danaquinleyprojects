import { useState, useMemo } from 'react'
import { useGifts } from './GiftData'
import { RecipientCard, RecipientForm } from './Recipients'
import { GiftRow, AddGift } from './GiftRow'
import { displayName, money, seasonStats, seasonsInDoc, currentSeason, isBoughtIn } from './model'
import './App.css'

function KeyGate() {
  const { unlock, error } = useGifts()
  const [key, setKey] = useState('')
  return (
    <form className="panel gate" onSubmit={e => { e.preventDefault(); if (key.trim()) unlock(key) }}>
      <p className="gate-icon">🎁</p>
      <h2>Enter your key</h2>
      <p className="muted small">Same key as your Nightstand hub. You only enter it once per device.</p>
      <input className="input" type="password" autoComplete="current-password" placeholder="Key" value={key} onChange={e => setKey(e.target.value)} />
      {error && <p className="error small">{error}</p>}
      <button className="btn" type="submit">Unlock</button>
    </form>
  )
}

const STATUS_TEXT = { saving: 'Saving…', offline: 'Offline: changes saved on this device', ready: 'Synced', loading: 'Loading…' }

export default function App() {
  const { doc, status, error, setError } = useGifts()
  const [season, setSeason] = useState(currentSeason())
  const [tab, setTab] = useState('people')
  const [filter, setFilter] = useState('all') // all | needs | ideas
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState(null)

  const stats = useMemo(() => seasonStats(doc, season), [doc, season])
  const seasons = useMemo(() => seasonsInDoc(doc), [doc])
  const groupNames = useMemo(() => [...new Set(doc.recipients.map(r => r.group || 'Other'))], [doc.recipients])

  const pool = doc.gifts.filter(g => !g.recipientId && (g.status === 'idea' || isBoughtIn(g, season)))
  const doneCount = doc.recipients.filter(r => stats.byRecipient[r.id]?.bought > 0).length

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = doc.recipients
      .filter(r => !q || displayName(r).toLowerCase().includes(q))
      .filter(r => filter === 'all'
        || (filter === 'needs' && !stats.byRecipient[r.id]?.bought)
        || (filter === 'ideas' && stats.byRecipient[r.id]?.ideas > 0))
      .sort((a, b) => displayName(a).localeCompare(displayName(b)))
    const out = {}
    for (const r of list) (out[r.group || 'Other'] ||= []).push(r)
    return Object.entries(out).sort(([a], [b]) => a.localeCompare(b))
  }, [doc.recipients, query, filter, stats])

  if (status === 'needs-key') return <div className="shell"><KeyGate /></div>

  return (
    <div className="shell">
      <header className="top">
        <a className="home" href="/" aria-label="Back to all projects">← Projects</a>
        <div className="brand">
          <h1>Gift Ledger</h1>
          <span className={`sync ${status}`}>{STATUS_TEXT[status]}</span>
        </div>
        <label className="season">
          <span>Christmas</span>
          <select value={season} onChange={e => setSeason(Number(e.target.value))}>
            {seasons.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
      </header>

      {error && <p className="banner">{error} <button className="link" onClick={() => setError(null)}>dismiss</button></p>}

      <section className="summary">
        <div className="stat">
          <span className="stat-num">{money(stats.total) || '$0'}</span>
          <span className="stat-label">spent for {season}</span>
        </div>
        <div className="stat">
          <span className="stat-num">{doneCount}<small>/{doc.recipients.length}</small></span>
          <span className="stat-label">have a gift</span>
        </div>
        <div className="groups">
          {Object.values(stats.groups).sort((a, b) => a.name.localeCompare(b.name)).map(g => (
            <div key={g.name} className="group-pill">
              <strong>{g.name}</strong>
              <span>{g.done}/{g.members} done</span>
              {g.tracked > 0 && <span>avg {money(g.avg)}</span>}
              {g.tracked > 0 && <span>total {money(g.total)}</span>}
            </div>
          ))}
        </div>
      </section>

      <nav className="tabs">
        <button className={tab === 'people' ? 'on' : ''} onClick={() => setTab('people')}>
          People <span>{doc.recipients.length}</span>
        </button>
        <button className={tab === 'pool' ? 'on' : ''} onClick={() => setTab('pool')}>
          On hand <span>{pool.length}</span>
        </button>
      </nav>

      {tab === 'people' && (
        <>
          <div className="toolbar">
            <input className="input search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search people…" />
            <div className="seg" role="group" aria-label="Filter">
              <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>All</button>
              <button className={filter === 'needs' ? 'on' : ''} onClick={() => setFilter('needs')}>Needs gift</button>
              <button className={filter === 'ideas' ? 'on' : ''} onClick={() => setFilter('ideas')}>Has ideas</button>
            </div>
            {!adding && <button className="btn" onClick={() => setAdding(true)}>+ Person / couple</button>}
          </div>

          {adding && <RecipientForm groups={groupNames} onDone={() => setAdding(false)} />}

          {doc.recipients.length === 0 && !adding && (
            <div className="empty">
              <p className="empty-icon">🎄</p>
              <p>Add the people (or couples) you buy for to start tracking ideas and spending.</p>
            </div>
          )}

          {grouped.map(([name, people]) => (
            <section key={name} className="group">
              <h3 className="group-title">
                {name}
                {stats.groups[name]?.tracked > 0 && <span>avg {money(stats.groups[name].avg)} / person</span>}
              </h3>
              {people.map(r => (
                <RecipientCard
                  key={r.id}
                  recipient={r}
                  stats={stats.byRecipient[r.id]}
                  group={stats.groups[r.group || 'Other']}
                  season={season}
                  groups={groupNames}
                  open={openId === r.id}
                  onToggle={() => setOpenId(openId === r.id ? null : r.id)}
                />
              ))}
            </section>
          ))}
          {doc.recipients.length > 0 && grouped.length === 0 && <p className="muted center">No one matches.</p>}
        </>
      )}

      {tab === 'pool' && (
        <section className="pool">
          <p className="muted small">
            Gifts you've bought (or ideas you've had) without a person yet. Use <em>Assign to…</em> to give one to someone.
          </p>
          <AddGift recipientId={null} season={season} defaultBought placeholder="Add a gift you have…" />
          {pool.length === 0 && <p className="muted center">Nothing on hand.</p>}
          {pool.map(g => <GiftRow key={g.id} gift={g} season={season} assignLabel="Assign to…" />)}
          {stats.unassignedSpent > 0 && <p className="muted small">{money(stats.unassignedSpent)} spent on unassigned gifts.</p>}
        </section>
      )}
    </div>
  )
}
