// Bulk-add books from pasted text. Two formats:
//
// 1. Kobo's library page (kobo.com → My Books, list view) copied out of the
//    browser: each book is a block of lines (title, author, series?, genre?)
//    ending in a status line like "Unread 12/10/2026" or "Finished 9/28/2026".
//    Each book goes to the shelf its Kobo status implies.
// 2. A plain list, one book per line: "Title by Author", "Title — Author",
//    "Title - Author", "Title<TAB>Author", "Title, Author" or just "Title".
//    These all go to the shelf picked in the form.
import { searchBooks } from '../api/bookSearch'
import { makeIndex, matchKey, SHELF_RANK, shelfPatch } from './bookModel'
import { SERVICES, targetState } from './hubSync'

// ── Kobo library page ─────────────────────────────────────────────────────

const KOBO_STATUS = /^(Unread|Finished|(\d{1,3})% read|Pre[‑-]?ordered|Buy Now.*?)\s+(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/i
const KOBO_CHROME = /^(all (items|states|genres) \(\d+\)|sort by:?|date added|show:?|grid|list|\d+|previous|next|title author series genre status date added actions)$/i
const KOBO_GENRES = /^(fiction & literature|science fiction & fantasy|romance|young adult - ya|kids|nonfiction|biography & memoir|comics, graphic novels, & manga|mystery & suspense|thriller|history|business & finance|health & wellness|lifestyle|religion|poetry|humour|humor|self help|cookbooks.*|teen)$/i

// Kobo puts marketing in titles: "Malibu Rising: A Read with Jenna Pick",
// "Pachinko (National Book Award Finalist)", "Cloud Atlas (20th Anniversary Edition)".
export function cleanKoboTitle(t) {
  return String(t)
    .replace(/\s*\((?:[^)]*(?:prize|award|book club|edition|winner|finalist|the hunger games)[^)]*)\)/gi, '')
    .replace(/:\s*(?:an? |the )?(?:read with jenna pick|gma book club pick|reese's book club|oprah's book club|national book award.*|illustrated edition)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function koboAuthor(line) {
  // "David Mitchell, Gabrielle Zevin" / "Brett Bean, Brett Bean +1" → first name listed
  return String(line).split(',')[0].replace(/\s*\+\d+\s*$/, '').trim()
}

function koboSeries(line) {
  const m = String(line).match(/^Book (\d+(?:\.\d+)?) - (.+)$/)
  return m ? { seriesName: m[2].trim(), seriesPosition: Number(m[1]) } : { seriesName: line.trim(), seriesPosition: null }
}

export const looksLikeKobo = (text) =>
  String(text).split(/\r?\n/).filter(l => KOBO_STATUS.test(l.trim())).length >= 2

export function parseKoboLibrary(text) {
  const out = []
  let block = []
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || KOBO_CHROME.test(line)) continue
    const st = line.match(KOBO_STATUS)
    if (!st) { block.push(line); continue }

    const [rawTitle, authorLine, ...rest] = block
    block = []
    if (!rawTitle) continue
    const status = st[1]
    const addedAt = new Date(Number(st[5]), Number(st[3]) - 1, Number(st[4]), 12).getTime()
    let shelf = 'owned', note = ''
    if (/^finished/i.test(status)) shelf = 'read'
    else if (st[2]) note = `${st[2]}% read on Kobo`
    else if (/^pre/i.test(status)) note = 'pre-ordered'
    else if (/^buy now/i.test(status)) { shelf = null; note = 'not bought (Buy Now)' }

    const seriesLine = rest.find(l => !KOBO_GENRES.test(l))
    const title = cleanKoboTitle(rawTitle)
    out.push({
      title,
      author: authorLine && !KOBO_GENRES.test(authorLine) ? koboAuthor(authorLine) : '',
      line: rawTitle,
      shelf,
      note,
      addedAt,
      ...(seriesLine ? koboSeries(seriesLine) : {}),
    })
  }
  return out
}

// ── plain list ────────────────────────────────────────────────────────────

// Stray UI text that tags along when copying a page.
const NOISE = /^(my books|books|audiobooks|all|ebooks?|read|unread|preview|finished|sort by.*|filter.*|download|read now|listen now|\d+%|\d+% read|\d+ (books|items)|new|kobo plus|purchased|archived?|more options|show more|load more|see all|series)$/i

function parsePlainList(text) {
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
    if (title) out.push({ title, author, line })
  }
  return out
}

// → { format: 'kobo' | 'list', entries: [{ title, author, line, shelf?, note?, addedAt?, seriesName?, seriesPosition? }] }
export function parseBookList(text) {
  const kobo = looksLikeKobo(text)
  const entries = kobo ? parseKoboLibrary(text) : parsePlainList(text)
  const seen = new Set()
  return {
    format: kobo ? 'kobo' : 'list',
    entries: entries.filter(e => {
      const key = `${e.title}|${e.author}`.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    }),
  }
}

// ── look up + plan ────────────────────────────────────────────────────────

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
const sleep = (ms) => new Promise(r => setTimeout(r, ms))
const entryBook = (e) => ({ title: e.title, authors: e.author ? [e.author] : [] })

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

// Look up covers / ISBNs → [{ entry, book, found }]. Books already in the
// hub aren't searched again (that's most of a re-import).
export async function resolveList(entries, currentBooks, onProgress) {
  const index = makeIndex(currentBooks)
  const out = []
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]
    const existing = index.find(entryBook(entry))
    let hit = null
    if (!existing && entry.shelf !== null) {
      try {
        hit = bestResult(entry, await searchBooks(`${entry.title} ${entry.author}`.trim()))
      } catch { /* offline / rate limited: keep the plain entry */ }
      await sleep(250)
    }
    const base = existing || hit || {
      id: matchKey(entryBook(entry)),
      ...entryBook(entry),
      isbn: '', coverUrl: null, pageCount: null, publishedDate: null,
    }
    out.push({ entry, book: base, found: !!(existing || hit) })
    onProgress?.(i + 1, entries.length)
  }
  return out
}

// What importing would do, given the current hub. Each row gets a target
// `shelf` (Kobo status, or the shelf picked for a plain list) and an action:
//  - add:  new book
//  - move: already in the hub on an earlier shelf (e.g. Wishlist → Owned)
//  - skip: already on that shelf or further along, not bought, or a duplicate
export function planListImport(currentBooks, rows, defaultShelf) {
  const index = makeIndex(currentBooks)
  const taken = new Set()
  return rows.map(row => {
    const shelf = row.entry.shelf === undefined ? defaultShelf : row.entry.shelf
    const existing = index.find(row.book) || index.find(entryBook(row.entry))
    const key = existing?.id || row.book.id
    if (shelf === null) return { ...row, shelf, existing, action: 'skip', key, why: row.entry.note }
    if (taken.has(key)) return { ...row, shelf, existing, action: 'skip', key, why: 'listed twice' }
    taken.add(key)
    if (!existing) return { ...row, shelf, existing: null, action: 'add', key }
    const forward = (SHELF_RANK[shelf] ?? 0) > (SHELF_RANK[existing.shelf] ?? 0)
    return { ...row, shelf, existing, action: forward ? 'move' : 'skip', key, why: forward ? '' : 'already in your hub' }
  })
}

// Build the books to save. With `checklist` off, the trackers count as
// already up to date (Kobo is always up to date: that's where it came from).
export function buildListImport(planned, { checklist, source }) {
  const now = Date.now()
  return planned.filter(p => p.include && p.action !== 'skip').map((p, i) => {
    const { shelf, entry } = p
    const fromKobo = entry.shelf !== undefined   // a Kobo library row: you bought it
    if (p.action === 'move') {
      const next = { ...p.existing, ...shelfPatch(p.existing, shelf), ...(fromKobo ? { owned: true } : {}) }
      if (!next.seriesName && entry.seriesName) Object.assign(next, { seriesName: entry.seriesName, seriesPosition: entry.seriesPosition })
      const synced = { ...(p.existing.synced || {}), kobo: targetState('kobo', next) }
      if (!checklist) for (const s of SERVICES) synced[s.key] = targetState(s.key, next)
      return { ...next, synced }
    }
    const book = {
      ...p.book,
      shelf,
      owned: fromKobo || shelf === 'owned' || undefined,
      progress: shelf === 'read' ? 100 : 0,
      addedAt: entry.addedAt || now - i,   // keep list order under "Recently added"
      source,
    }
    if (entry.seriesName && !book.seriesName) {
      book.seriesName = entry.seriesName
      book.seriesPosition = entry.seriesPosition
    }
    book.synced = Object.fromEntries(SERVICES.map(s => [
      s.key,
      (!checklist || s.key === 'kobo') ? targetState(s.key, book) : null,
    ]))
    return book
  })
}
