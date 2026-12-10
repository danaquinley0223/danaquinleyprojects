import { useState } from 'react'
import { useGifts } from './GiftData'
import { GiftRow, AddGift } from './GiftRow'
import { displayName, money, parsePrice, isBoughtIn, DEFAULT_GROUPS } from './model'

export function RecipientForm({ initial, groups, onDone }) {
  const { addRecipient, updateRecipient } = useGifts()
  const [type, setType] = useState(initial?.type || 'person')
  const [name, setName] = useState(initial?.name || '')
  const [a, setA] = useState(initial?.members?.[0] || '')
  const [b, setB] = useState(initial?.members?.[1] || '')
  const [group, setGroup] = useState(initial?.group || 'Family')
  const [budget, setBudget] = useState(initial?.budget ?? '')
  const [note, setNote] = useState(initial?.note || '')

  const valid = type === 'person' ? name.trim() : (a.trim() && b.trim())

  const submit = (e) => {
    e.preventDefault()
    if (!valid) return
    const data = {
      type,
      name: type === 'person' ? name.trim() : '',
      members: type === 'couple' ? [a.trim(), b.trim()] : [],
      group: group.trim() || 'Other',
      budget: parsePrice(budget),
      note: note.trim(),
    }
    if (initial) updateRecipient(initial.id, data)
    else addRecipient(data)
    onDone?.()
  }

  const allGroups = [...new Set([...DEFAULT_GROUPS, ...groups])]

  return (
    <form className="recipient-form panel" onSubmit={submit}>
      <div className="seg wide" role="group" aria-label="Type">
        <button type="button" className={type === 'person' ? 'on' : ''} onClick={() => setType('person')}>🙂 Person</button>
        <button type="button" className={type === 'couple' ? 'on' : ''} onClick={() => setType('couple')}>💑 Couple</button>
      </div>
      {type === 'person' ? (
        <input className="input" value={name} onChange={e => setName(e.target.value)} placeholder="Name" autoFocus />
      ) : (
        <div className="two">
          <input className="input" value={a} onChange={e => setA(e.target.value)} placeholder="First name" autoFocus />
          <span className="amp">&amp;</span>
          <input className="input" value={b} onChange={e => setB(e.target.value)} placeholder="Second name" />
        </div>
      )}
      <div className="two">
        <label className="field">
          <span>Group</span>
          <input className="input" list="group-options" value={group} onChange={e => setGroup(e.target.value)} />
          <datalist id="group-options">{allGroups.map(g => <option key={g} value={g} />)}</datalist>
        </label>
        <label className="field">
          <span>Budget (optional)</span>
          <input className="input" value={budget} onChange={e => setBudget(e.target.value)} placeholder="$" inputMode="decimal" />
        </label>
      </div>
      <input className="input" value={note} onChange={e => setNote(e.target.value)} placeholder="Notes (sizes, likes, already has…)" />
      <div className="row-actions">
        <button className="btn" type="submit" disabled={!valid}>{initial ? 'Save' : 'Add'}</button>
        <button className="btn ghost" type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}

function SpendBar({ stats, group, budget }) {
  const scale = Math.max(budget || 0, group.max, stats.spent, 1)
  const diff = stats.spent - group.avg
  let label = null
  if (budget) {
    const left = budget - stats.spent
    label = left >= 0 ? `${money(left)} left of ${money(budget)}` : `${money(-left)} over ${money(budget)} budget`
  } else if (group.tracked > 0 && group.members > 1) {
    label = Math.abs(diff) < 1 ? `right at ${group.name} avg` : `${money(Math.abs(diff))} ${diff > 0 ? 'above' : 'below'} ${group.name} avg`
  }
  return (
    <div className="spend">
      <div className="spend-bar">
        <span style={{ width: `${(stats.spent / scale) * 100}%` }} className={budget && stats.spent > budget ? 'over' : ''} />
        {!budget && group.avg > 0 && <i style={{ left: `${(group.avg / scale) * 100}%` }} title={`${group.name} average`} />}
        {budget > 0 && <i style={{ left: `${(budget / scale) * 100}%` }} title="Budget" />}
      </div>
      {label && <span className="spend-label">{label}</span>}
    </div>
  )
}

export function RecipientCard({ recipient, stats, group, season, groups, open, onToggle }) {
  const { doc, removeRecipient } = useGifts()
  const [editing, setEditing] = useState(false)

  const mine = doc.gifts.filter(g => g.recipientId === recipient.id)
  const bought = mine.filter(g => isBoughtIn(g, season))
  const ideas = mine.filter(g => g.status === 'idea')
  const past = mine.filter(g => g.status === 'bought' && g.season && g.season < season)
    .sort((x, y) => y.season - x.season)

  if (editing) return <RecipientForm initial={recipient} groups={groups} onDone={() => setEditing(false)} />

  const showSpend = stats.priced > 0 || recipient.budget || group.tracked > 0

  return (
    <article className={`card ${open ? 'open' : ''} ${bought.length ? 'done' : ''}`}>
      <button className="card-head" onClick={onToggle} aria-expanded={open}>
        <div className="card-name">
          <span className="who">{recipient.type === 'couple' ? '💑' : '🙂'}</span>
          <span>{displayName(recipient)}</span>
        </div>
        <div className="card-meta">
          {bought.length > 0
            ? <span className="pill green">{bought.length} bought</span>
            : <span className="pill red">needs a gift</span>}
          {ideas.length > 0 && <span className="pill">{ideas.length} idea{ideas.length === 1 ? '' : 's'}</span>}
          {stats.priced > 0 && <strong className="card-spent">{money(stats.spent)}</strong>}
          <span className="chev">{open ? '▾' : '▸'}</span>
        </div>
      </button>
      {showSpend && <SpendBar stats={stats} group={group} budget={recipient.budget} />}

      {open && (
        <div className="card-body">
          {recipient.note && <p className="recipient-note">📝 {recipient.note}</p>}

          {bought.length > 0 && (
            <section>
              <h4>Bought for {season}</h4>
              {bought.map(g => <GiftRow key={g.id} gift={g} season={season} />)}
            </section>
          )}

          <section>
            <h4>Ideas</h4>
            {ideas.length === 0 && <p className="muted small">No ideas yet.</p>}
            {ideas.map(g => <GiftRow key={g.id} gift={g} season={season} />)}
          </section>

          <AddGift recipientId={recipient.id} season={season} />

          {past.length > 0 && (
            <details className="past">
              <summary>Given in past years ({past.length})</summary>
              {past.map(g => (
                <div key={g.id} className="past-row">
                  <span className="muted">{g.season}</span> {g.title} {g.price != null && <span className="muted">{money(g.price)}</span>}
                </div>
              ))}
            </details>
          )}

          <div className="row-actions card-foot">
            <button className="btn ghost small" onClick={() => setEditing(true)}>Edit {recipient.type === 'couple' ? 'couple' : 'person'}</button>
            <button
              className="btn ghost small danger"
              onClick={() => {
                if (confirm(`Remove ${displayName(recipient)}? Their ideas are deleted; anything already bought moves to On hand.`)) removeRecipient(recipient.id)
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </article>
  )
}
