import { useState } from 'react'
import { useHub } from '../context/HubContext'
import './HubGate.css'

// Everything in Nightstand now reads from the private hub, so ask for the key
// (once per device) before showing any page.
export default function HubGate({ children }) {
  const { status, error, unlock, refresh } = useHub()
  const [key, setKey] = useState('')

  if (status === 'ready') return children
  if (status === 'loading') return <div className="spinner" style={{ marginTop: 60 }} />
  if (status === 'error') return (
    <div className="empty">
      <p className="empty-title">Couldn't reach your hub</p>
      <p>{error}</p>
      <button className="btn-ghost" style={{ marginTop: 16 }} onClick={refresh}>Try again</button>
    </div>
  )

  return (
    <form className="panel hub-gate" onSubmit={e => { e.preventDefault(); if (key.trim()) unlock(key) }}>
      <p className="hub-gate-icon">&#128273;</p>
      <h2>Enter your hub key</h2>
      <p className="hub-gate-sub">Your books sync across devices, so Nightstand is locked with a private key. You only enter it once per device.</p>
      <input
        className="hub-gate-input"
        type="password"
        autoComplete="current-password"
        placeholder="Hub key"
        value={key}
        onChange={e => setKey(e.target.value)}
      />
      {error && <p className="hub-gate-error">{error}</p>}
      <button className="btn" type="submit">Unlock</button>
    </form>
  )
}
