// One book model for all of Nightstand. Books live in the hub (Workers KV) and
// carry a `shelf`; the older pages (Shelf, Match, Roulette, Insights,
// Releases) read the StoryGraph-style `readStatus`, derived from it here.
import { SERVICES, targetState } from './hubSync'

export const SHELF_RANK = { wishlist: 0, owned: 1, reading: 2, read: 3, dnf: 3 }

export function shelfFromStoryGraph(readStatus, owned) {
  if (readStatus === 'currently-reading') return 'reading'
  if (readStatus === 'read') return 'read'
  if (readStatus === 'did-not-finish') return 'dnf'
  return owned ? 'owned' : 'wishlist'
}

const READ_STATUS = {
  wishlist: 'to-read',
  owned: 'to-read',
  reading: 'currently-reading',
  read: 'read',
  dnf: 'did-not-finish',
}

export function readStatusToShelf(readStatus, book) {
  if (readStatus === 'to-read') return book.owned || book.shelf === 'owned' ? 'owned' : 'wishlist'
  return shelfFromStoryGraph(readStatus, book.owned)
}

// Add the legacy fields the older pages expect.
export function withReadStatus(book) {
  return {
    ...book,
    readStatus: READ_STATUS[book.shelf] || 'to-read',
    owned: !!book.owned || book.shelf === 'owned',
    authors: book.authors || [],
    moods: book.moods || [],
    genres: book.genres || [],
  }
}

// Side effects of moving a book to a shelf (start/finish dates, progress).
export function shelfPatch(book, shelf) {
  const patch = { shelf }
  if (shelf === 'owned') patch.owned = true
  if (shelf === 'reading' && !book.startedAt) patch.startedAt = Date.now()
  if (shelf === 'read') { patch.progress = 100; patch.finishedAt = book.finishedAt || Date.now() }
  // Starting (or finishing) a book takes it out of the Up next queue.
  if (!QUEUEABLE.includes(shelf)) patch.upNext = null
  return patch
}

// ── Up next queue ─────────────────────────────────────────────────────────
// Books you plan to read next, in order. `book.upNext` is a sort rank
// (lower = sooner); null means not queued.

export const QUEUEABLE = ['owned', 'wishlist']

export function upNextQueue(books) {
  return books
    .filter(b => b.upNext != null && QUEUEABLE.includes(b.shelf))
    .sort((a, b) => a.upNext - b.upNext)
}

// Patches ([id, patch]) that renumber the queue 1..n in the given order.
export function renumber(ordered) {
  return ordered
    .map((b, i) => [b, i + 1])
    .filter(([b, rank]) => b.upNext !== rank)
    .map(([b, rank]) => [b.id, { upNext: rank }])
}

// ── matching the same book across sources ─────────────────────────────────

function slug(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

// Title without series / subtitle noise + author's last name.
export function matchKey(book) {
  const title = String(book.title || '').replace(/\s*[([].*?[)\]]\s*/g, ' ').split(':')[0]
  const last = String(book.authors?.[0] || '').trim().split(/\s+/).pop()
  return slug(`${title}-${last}`)
}

export function makeIndex(books) {
  const byId = new Map(), byIsbn = new Map(), byKey = new Map()
  for (const b of books) {
    byId.set(b.id, b)
    if (b.isbn) byIsbn.set(b.isbn, b)
    byKey.set(matchKey(b), b)
  }
  return {
    find: (b) => byId.get(b.id) || (b.isbn && byIsbn.get(b.isbn)) || byKey.get(matchKey(b)) || null,
  }
}

// ── StoryGraph import ─────────────────────────────────────────────────────

// Fields StoryGraph is the source of truth for.
const SG_FIELDS = [
  'format', 'dateAdded', 'lastDateRead', 'datesRead', 'readCount', 'moods', 'pace',
  'starRating', 'contentWarnings', 'tags', 'review',
]

const baselineSynced = (book) =>
  Object.fromEntries(SERVICES.map(s => [s.key, targetState(s.key, book)]))

// Merge a parsed StoryGraph row into an existing hub book (or create one).
// - New books are treated as already in sync everywhere, so a first import
//   doesn't flood the checklist; only later changes create sync tasks.
// - Existing books only move *forward* (wishlist → owned → reading → read),
//   so a book you added on your phone isn't bumped back by an older export.
// - StoryGraph is marked synced after the merge (it's where the data came from).
export function mergeStoryGraph(existing, row) {
  const sgShelf = shelfFromStoryGraph(row.readStatus, row.owned)

  if (!existing) {
    const book = {
      ...row,
      id: row.id,
      shelf: sgShelf,
      progress: sgShelf === 'read' ? 100 : 0,
      addedAt: Date.parse(row.dateAdded) || Date.now(),
      source: 'storygraph',
    }
    delete book.readStatus
    book.synced = baselineSynced(book)
    return { book, change: 'added' }
  }

  const next = { ...existing }
  for (const f of SG_FIELDS) {
    const v = row[f]
    if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) next[f] = v
  }
  if (row.owned) next.owned = true
  if (!next.isbn && row.isbn) next.isbn = row.isbn
  if ((SHELF_RANK[sgShelf] ?? 0) > (SHELF_RANK[existing.shelf] ?? 0)) {
    Object.assign(next, shelfPatch(existing, sgShelf))
  }
  next.synced = { ...(existing.synced || {}), storygraph: targetState('storygraph', next) }

  const changed = JSON.stringify(next) !== JSON.stringify(existing)
  return { book: next, change: changed ? 'updated' : 'unchanged' }
}

// Dry-run a StoryGraph import against the current books →
// { books: [to save], counts: {added, updated, unchanged}, shelves: {shelf: n new}, newWishlist: [id] }
export function planStoryGraphImport(currentBooks, rows) {
  const index = makeIndex(currentBooks)
  const books = [], counts = { added: 0, updated: 0, unchanged: 0 }
  const shelves = {}, newWishlist = [], taken = new Set()
  for (const row of rows) {
    const existing = index.find(row)
    const id = existing?.id || row.id
    if (taken.has(id)) continue // two rows → same book
    taken.add(id)
    const { book, change } = mergeStoryGraph(existing, row)
    counts[change]++
    if (change !== 'unchanged') books.push(book)
    if (change === 'added') {
      shelves[book.shelf] = (shelves[book.shelf] || 0) + 1
      if (book.shelf === 'wishlist') newWishlist.push(book.id)
    }
  }
  return { books, counts, shelves, newWishlist }
}

// Books from before the hub existed, saved only in this browser.
export const LEGACY_KEY = 'ns-books'
export function legacyBooks() {
  try { return JSON.parse(localStorage.getItem(LEGACY_KEY) || '[]') }
  catch { return [] }
}
