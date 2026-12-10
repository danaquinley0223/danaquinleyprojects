// Bulk-add books from a pasted list: one book per line, e.g. a Kobo
// "My Books" page copied out of the browser, or a list typed by hand.
//
// Understands "Title by Author", "Title — Author", "Title - Author",
// "Title<TAB>Author" and "Title, Author" (CSV-ish), or just "Title".
import { searchBooks } from '../api/bookSearch'
import { makeIndex, matchKey, SHELF_RANK, shelfPatch } from './bookModel'
import { SERVICES, targetState } from './hubSync'

// Lines that show up when copying Kobo's library page that aren't books.
const NOISE = /^(my books|books|audiobooks|all|ebooks?|read|unread|preview|finished|sort by.*|filter.*|download|read now|listen now|\d+%|\d+% read|\d+ (books|items)|new|kobo plus|purchased|archived?|more options|show more|load more|see all|series)$/i

export function parseBookList(text) {
  const seen = new Set()
  const out = []
  for (let line of String(text).split(/\r?\n/)) {
    line = line.replace(/^\s*(\d+[.)]|[-*•])\s+/, '').trim()   // list markers
    if (!line || line.length < 2 || NOISE.test(line)) continue
    let title = line, author = ''
    const m =
      line.match(/^(.+?)\t+(.+)$/) ||
      line.match(/^(.+?)\s+by\s+(.+)$/i) ||
      line.match(/^(.+?)\s+[—–]\s+(.+)$/) ||
      line.match(/^(.+?)\s+-\s+(.+)$/)
    if (m) { title = m[1]; author = m[2] }
    else if (/^"[^"]+",/.test(line)) {
      const csv = line.match(/^"([^"]+)",\s*"?([^"]*)"?/)
      title = csv[1]; author = csv[2]
    }
    title = title.replace(/^"|"$/g, '').trim()
    author = author.split(/\t/)[0].replace(/^"|"$/g, '').trim()
    const key = `${title}|${author}`.toLowerCase()
    if (!title || seen.has(key)) continue
    seen.add(key)
    out.push({ title, author, line })
  }
  return out
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const sleep = (ms) => new Promise(r => setTimeout(r, ms))

// Pick the search result that's really this book (author's last name matches
// and the main title matches), or null.
function bestResult(entry, results) {
  const want = norm(entry.title.split(/[:(]/)[0])
  const last = norm(entry.author).split(' ').pop()
  return results.find(r => {
    const got = norm(String(r.title).split(/[:(]/)[0])
    const titleOk = got === want || got.startsWith(want) || want.startsWith(got)
    const authorOk = !last || r.authors.some(a => norm(a).includes(last))
    return titleOk && authorOk
  }) || null
}

// Look each line up (covers, ISBN, page count) → [{ entry, book, found }]
export async function resolveList(entries, onProgress) {
  const out = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    let hit = null
    try {
      hit = bestResult(entry, await searchBooks(`${entry.title} ${entry.author}`.trim()))
    } catch { /* offline / rate limited: keep the plain entry */ }
    const book = hit || {
      id: matchKey({ title: entry.title, authors: [entry.author] }),
      title: entry.title,
      authors: entry.author ? [entry.author] : [],
      isbn: '', coverUrl: null, pageCount: null, publishedDate: null,
    }
    out.push({ entry, book, found: !!hit })
    onProgress?.(i + 1, entries.length)
    await sleep(250)
  }
  return out
}

// What importing these onto `shelf` would do, given the current hub.
// Each row → { ...row, existing, action: 'add' | 'move' | 'skip', key }
//  - add: new book
//  - move: already in the hub on an earlier shelf (e.g. Wishlist → Owned)
//  - skip: already on this shelf or further along (reading, finished…)
export function planListImport(currentBooks, rows, shelf) {
  const index = makeIndex(currentBooks)
  const taken = new Set()
  return rows.map(row => {
    const existing = index.find(row.book) || index.find({ ...row.book, isbn: '' })
    const key = existing?.id || row.book.id
    if (taken.has(key)) return { ...row, existing, action: 'skip', key, dupe: true }
    taken.add(key)
    if (!existing) return { ...row, existing: null, action: 'add', key }
    const forward = (SHELF_RANK[shelf] ?? 0) > (SHELF_RANK[existing.shelf] ?? 0)
    return { ...row, existing, action: forward ? 'move' : 'skip', key }
  })
}

// Build the books to save. With `checklist` off, the trackers count as
// already up to date (Kobo is always up to date: you bought it there).
export function buildListImport(planned, shelf, { checklist, source }) {
  const now = Date.now()
  return planned.filter(p => p.include && p.action !== 'skip').map((p, i) => {
    if (p.action === 'move') {
      const next = { ...p.existing, ...shelfPatch(p.existing, shelf) }
      const synced = { ...(p.existing.synced || {}), kobo: targetState('kobo', next) }
      if (!checklist) for (const s of SERVICES) synced[s.key] = targetState(s.key, next)
      return { ...next, synced }
    }
    const book = {
      ...p.book,
      shelf,
      owned: shelf === 'owned' || undefined,
      progress: 0,
      addedAt: now - i,          // keep list order under "Recently added"
      source,
    }
    book.synced = Object.fromEntries(SERVICES.map(s => [
      s.key,
      (!checklist || s.key === 'kobo') ? targetState(s.key, book) : null,
    ]))
    return book
  })
}
