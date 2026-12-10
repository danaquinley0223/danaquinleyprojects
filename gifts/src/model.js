// Data model
//   recipient: { id, type: 'person' | 'couple', name, members: [a, b], group, budget, note }
//   gift:      { id, title, recipientId | null, status: 'idea' | 'bought',
//                price, link, note, season (year it was bought for), wrapped, createdAt }
// Ideas have no season — they carry over until bought. Unassigned gifts
// (recipientId null) are the "On hand" pool.

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4)

export const emptyDoc = () => ({ recipients: [], gifts: [] })

export const currentSeason = () => new Date().getFullYear()

export const displayName = (r) =>
  r ? (r.type === 'couple' ? (r.members || []).filter(Boolean).join(' & ') : r.name) || 'Unnamed' : 'On hand'

export const DEFAULT_GROUPS = ['Family', 'Friends', 'Coworkers']

export function money(n) {
  if (n == null || n === '' || Number.isNaN(Number(n))) return ''
  const v = Number(n)
  return '$' + v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })
}

export function parsePrice(v) {
  if (v == null || String(v).trim() === '') return null
  const n = parseFloat(String(v).replace(/[^0-9.]/g, ''))
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null
}

export const isBoughtIn = (g, season) => g.status === 'bought' && g.season === season

// Per-recipient spend for a season, and per-group averages for "spend evenly".
export function seasonStats(doc, season) {
  const byRecipient = {}
  for (const r of doc.recipients) byRecipient[r.id] = { spent: 0, bought: 0, priced: 0, ideas: 0 }
  for (const g of doc.gifts) {
    const s = byRecipient[g.recipientId]
    if (!s) continue
    if (g.status === 'idea') s.ideas++
    if (isBoughtIn(g, season)) {
      s.bought++
      if (g.price != null) { s.spent += g.price; s.priced++ }
    }
  }
  const groups = {}
  for (const r of doc.recipients) {
    const name = r.group || 'Other'
    const s = byRecipient[r.id]
    const gr = groups[name] ||= { name, members: 0, total: 0, max: 0, tracked: 0, done: 0 }
    gr.members++
    gr.total += s.spent
    gr.max = Math.max(gr.max, s.spent)
    if (s.priced) gr.tracked++
    if (s.bought) gr.done++
  }
  for (const gr of Object.values(groups)) {
    // average over everyone in the group, so someone at $0 counts as behind
    gr.avg = gr.members ? gr.total / gr.members : 0
  }
  const total = Object.values(byRecipient).reduce((n, s) => n + s.spent, 0)
  const unassignedSpent = doc.gifts
    .filter(g => !g.recipientId && isBoughtIn(g, season) && g.price != null)
    .reduce((n, g) => n + g.price, 0)
  return { byRecipient, groups, total: total + unassignedSpent, unassignedSpent }
}

export function seasonsInDoc(doc) {
  const set = new Set([currentSeason()])
  for (const g of doc.gifts) if (g.season) set.add(g.season)
  return [...set].sort((a, b) => b - a)
}
