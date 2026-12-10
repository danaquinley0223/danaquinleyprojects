// Which outside services each hub book should be reflected in, and whether
// they've been updated yet. `book.synced[service]` records the state we last
// marked as done there; a service is pending when that differs from target.

export const SHELVES = [
  { value: 'wishlist', label: 'Wishlist' },
  { value: 'owned', label: 'Owned · TBR' },
  { value: 'reading', label: 'Reading' },
  { value: 'read', label: 'Finished' },
  { value: 'dnf', label: 'DNF' },
]

const q = (b) => encodeURIComponent(`${b.title} ${b.authors?.[0] || ''}`.trim())

export const SERVICES = [
  { key: 'kobo', name: 'Kobo', url: (b) => `https://www.kobo.com/us/en/search?query=${q(b)}` },
  { key: 'storygraph', name: 'StoryGraph', url: (b) => `https://app.thestorygraph.com/browse?search_term=${q(b)}` },
  // No web search for these two — open the app and copy the title to paste in.
  { key: 'margins', name: 'Margins', url: () => 'margins://', copyTitle: true },
  { key: 'mustread', name: 'Must Read', url: () => 'mustreadapp://', copyTitle: true },
]

// What each service should currently say about this book (null = not there).
export function targetState(serviceKey, book) {
  if (serviceKey === 'kobo') return book.shelf === 'wishlist' ? 'wishlist' : null
  if (book.shelf === 'wishlist') return null
  if (book.shelf === 'reading') return `reading:${book.progress || 0}`
  return book.shelf // 'owned' | 'read' | 'dnf'
}

function actionLabel(serviceKey, from, to) {
  if (to == null) return serviceKey === 'kobo' ? 'Remove from wishlist' : 'Remove'
  if (to === 'wishlist') return 'Add to wishlist'
  if (to === 'owned') return 'Add as owned · to-read'
  if (to === 'read') return 'Mark finished'
  if (to === 'dnf') return 'Mark did not finish'
  const pct = Number(to.split(':')[1]) || 0
  if (from?.startsWith('reading')) return `Update progress → ${pct}%`
  return pct > 0 ? `Mark reading · ${pct}%` : 'Mark currently reading'
}

// → [{ service, target, done, label }] for every service relevant to the book.
export function syncTasks(book) {
  const synced = book.synced || {}
  return SERVICES.map(service => {
    const target = targetState(service.key, book)
    const current = synced[service.key] ?? null
    if (target == null && current == null) return null
    const done = current === target
    return { service, target, done, label: done ? null : actionLabel(service.key, current, target) }
  }).filter(Boolean)
}

export const pendingCount = (book) => syncTasks(book).filter(t => !t.done).length
