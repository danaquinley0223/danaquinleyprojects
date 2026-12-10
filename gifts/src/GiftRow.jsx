import { useState } from 'react'
import { useGifts } from './GiftData'
import { displayName, money, parsePrice } from './model'

// Select for moving a gift to someone else, or into the unassigned pool.
export function MoveSelect({ gift, label = 'Move to…', onMoved }) {
  const { doc, updateGift } = useGifts()
  const options = [...doc.recipients].sort((a, b) => displayName(a).localeCompare(displayName(b)))
  return (
    <select
      className="mini-select"
      value=""
      aria-label={label}
      onChange={e => {
        const v = e.target.value
        if (!v) return
        updateGift(gift.id, { recipientId: v === '__pool' ? null : v })
        onMoved?.()
      }}
    >
      <option value="">{label}</option>
      {gift.recipientId && <option value="__pool">🎁 On hand (unassigned)</option>}
      {options.filter(r => r.id !== gift.recipientId).map(r => (
        <option key={r.id} value={r.id}>{r.type === 'couple' ? '💑 ' : ''}{displayName(r)}</option>
      ))}
    </select>
  )
}

export function GiftRow({ gift, season, showMove = true, assignLabel }) {
  const { updateGift, removeGift } = useGifts()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(null)
  const bought = gift.status === 'bought'

  const toggleBought = () => updateGift(gift.id, bought
    ? { status: 'idea', season: null, wrapped: false }
    : { status: 'bought', season, boughtAt: Date.now() })

  const startEdit = () => {
    setDraft({ title: gift.title, price: gift.price ?? '', link: gift.link || '', note: gift.note || '' })
    setEditing(true)
  }
  const saveEdit = (e) => {
    e.preventDefault()
    if (!draft.title.trim()) return
    updateGift(gift.id, { title: draft.title.trim(), price: parsePrice(draft.price), link: draft.link.trim(), note: draft.note.trim() })
    setEditing(false)
  }

  if (editing) {
    return (
      <form className="gift-row editing" onSubmit={saveEdit}>
        <input className="input" value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} placeholder="Gift" autoFocus />
        <div className="gift-edit-grid">
          <input className="input" value={draft.price} onChange={e => setDraft({ ...draft, price: e.target.value })} placeholder="Price (optional)" inputMode="decimal" />
          <input className="input" value={draft.link} onChange={e => setDraft({ ...draft, link: e.target.value })} placeholder="Link (optional)" inputMode="url" />
        </div>
        <input className="input" value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} placeholder="Note (size, color, where to buy…)" />
        <div className="row-actions">
          <button className="btn small" type="submit">Save</button>
          <button className="btn ghost small" type="button" onClick={() => setEditing(false)}>Cancel</button>
          <button
            className="btn ghost small danger push-right"
            type="button"
            onClick={() => { if (confirm(`Delete "${gift.title}"?`)) removeGift(gift.id) }}
          >
            Delete
          </button>
        </div>
      </form>
    )
  }

  return (
    <div className={`gift-row ${bought ? 'bought' : 'idea'}`}>
      <button
        className={`status-dot ${bought ? 'on' : ''}`}
        onClick={toggleBought}
        title={bought ? 'Bought. Tap to move back to ideas.' : 'Idea. Tap to mark bought.'}
        aria-label={bought ? 'Mark as idea' : 'Mark as bought'}
      >
        {bought ? '✓' : ''}
      </button>
      <div className="gift-main" onClick={startEdit}>
        <div className="gift-title">
          {gift.title}
          {gift.link && (
            <a href={gift.link} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="gift-link">↗</a>
          )}
        </div>
        {gift.note && <div className="gift-note">{gift.note}</div>}
      </div>
      {gift.price != null && <span className="gift-price">{money(gift.price)}</span>}
      {bought && (
        <button
          className={`wrap-toggle ${gift.wrapped ? 'on' : ''}`}
          onClick={() => updateGift(gift.id, { wrapped: !gift.wrapped })}
          title={gift.wrapped ? 'Wrapped' : 'Not wrapped yet'}
        >
          {gift.wrapped ? '🎀' : '📦'}
        </button>
      )}
      {showMove && <MoveSelect gift={gift} label={assignLabel || 'Move…'} />}
    </div>
  )
}

// Quick add: title, optional price, idea or bought.
export function AddGift({ recipientId, season, defaultBought = false, placeholder = 'Add a gift idea…' }) {
  const { addGift } = useGifts()
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [bought, setBought] = useState(defaultBought)

  const submit = (e) => {
    e.preventDefault()
    if (!title.trim()) return
    addGift({
      title: title.trim(),
      price: parsePrice(price),
      recipientId,
      status: bought ? 'bought' : 'idea',
      season: bought ? season : null,
      boughtAt: bought ? Date.now() : undefined,
    })
    setTitle('')
    setPrice('')
  }

  return (
    <form className="add-gift" onSubmit={submit}>
      <input className="input grow" value={title} onChange={e => setTitle(e.target.value)} placeholder={placeholder} />
      <input className="input price" value={price} onChange={e => setPrice(e.target.value)} placeholder="$" inputMode="decimal" aria-label="Price (optional)" />
      <div className="seg" role="group" aria-label="Status">
        <button type="button" className={!bought ? 'on' : ''} onClick={() => setBought(false)}>Idea</button>
        <button type="button" className={bought ? 'on' : ''} onClick={() => setBought(true)}>Bought</button>
      </div>
      <button className="btn small" type="submit" disabled={!title.trim()}>Add</button>
    </form>
  )
}
