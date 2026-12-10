// TV / movie adaptations of a book, so upcoming ones can be read first.
//
// Two sources:
// - book.screen: found automatically on Wikidata (films / series whose
//   "based on" points at the book or its series). Good for anything with a
//   release date; often misses projects that are only "in development".
// - book.screenManual: what you entered yourself. It wins over Wikidata.

const SPARQL = 'https://query.wikidata.org/sparql'
export const SCREEN_STALE_MS = 14 * 24 * 60 * 60 * 1000

export const SCREEN_STATUSES = [
  { value: 'announced', label: 'Announced' },
  { value: 'development', label: 'In development' },
  { value: 'filming', label: 'Filming' },
  { value: 'post', label: 'Post-production' },
  { value: 'dated', label: 'Release date set' },
  { value: 'released', label: 'Released' },
]

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')

function kindOf(typeLabel) {
  const t = String(typeLabel || '').toLowerCase()
  if (/series|television|miniseries|tv /.test(t)) return 'tv'
  if (/film|movie/.test(t)) return 'movie'
  return null // games, plays, comics… not what we're after
}

// → { checkedAt, works: [{ title, kind, date, url }] }
export async function lookupScreen(book) {
  const title = String(book.title || '').split(/[:(]/)[0].trim()
  const last = String(book.authors?.[0] || '').trim().split(/\s+/).pop()?.toLowerCase() || ''
  const query = `
SELECT ?work ?workLabel ?typeLabel ?date WHERE {
  SERVICE wikibase:mwapi {
    bd:serviceParam wikibase:endpoint "www.wikidata.org"; wikibase:api "EntitySearch";
      mwapi:search "${esc(title)}"; mwapi:language "en".
    ?book wikibase:apiOutputItem mwapi:item.
  }
  ?book wdt:P50 ?author . ?author rdfs:label ?an .
  FILTER(LANG(?an) = "en" && CONTAINS(LCASE(?an), "${esc(last)}"))
  { ?work wdt:P144 ?book } UNION { ?book wdt:P179 ?series . ?work wdt:P144 ?series }
  OPTIONAL { ?work wdt:P31 ?type }
  OPTIONAL { ?work wdt:P577 ?date }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
}`
  const res = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(query)}`)
  if (!res.ok) throw new Error(`Wikidata ${res.status}`)
  const rows = (await res.json()).results?.bindings || []

  // One entry per work, keeping its earliest (premiere) date.
  const byWork = new Map()
  for (const r of rows) {
    const kind = kindOf(r.typeLabel?.value)
    const url = r.work.value.replace(/^http:/, 'https:')
    const prev = byWork.get(url)
    if (!kind && !prev) continue
    const date = r.date?.value?.slice(0, 10) || null
    byWork.set(url, {
      title: r.workLabel?.value || title,
      kind: prev?.kind || kind,
      date: [prev?.date, date].filter(Boolean).sort()[0] || null,
      url,
    })
  }
  return { checkedAt: Date.now(), works: [...byWork.values()].filter(w => w.kind) }
}

const today = () => new Date().toISOString().slice(0, 10)

// Dates may be "2027", "2027-03" or "2027-03-14". Pad so they sort and
// compare as the *end* of that period (a "2027" release isn't past until 2028).
const padEnd = (d) => d.length === 4 ? `${d}-12-31` : d.length === 7 ? `${d}-31` : d

export function formatScreenDate(d) {
  if (!d) return ''
  if (d.length === 4) return d
  const [y, m, day] = d.split('-').map(Number)
  const opts = { month: 'short', year: 'numeric', ...(day ? { day: 'numeric' } : {}) }
  return new Date(y, m - 1, day || 1).toLocaleDateString('en-US', opts)
}

// The one adaptation worth showing for a book, or null.
// → { kind, title, date, status, upcoming, released, manual, url }
export function screenInfo(book) {
  const m = book.screenManual
  if (m && (m.kind || m.status || m.date)) {
    const date = m.date || null
    const released = m.status === 'released' || (date && padEnd(date) < today())
    return { kind: m.kind || 'movie', title: m.title || '', date, status: released ? 'released' : (m.status || 'development'), upcoming: !released, released, manual: true, url: m.url || null }
  }
  const works = book.screen?.works || []
  if (!works.length) return null
  const t = today()
  const upcoming = works.filter(w => !w.date || padEnd(w.date) >= t)
    .sort((a, b) => (a.date ? padEnd(a.date) : '9999').localeCompare(b.date ? padEnd(b.date) : '9999'))[0]
  const w = upcoming || works.sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0]
  return {
    kind: w.kind, title: w.title, date: w.date,
    status: upcoming ? (w.date ? 'dated' : 'development') : 'released',
    upcoming: !!upcoming, released: !upcoming, manual: false, url: w.url,
  }
}

// Sort key: soonest upcoming release first, then undated upcoming
// projects, then already-released adaptations, then books with none.
export function screenSortKey(book) {
  const s = screenInfo(book)
  if (!s) return '4'
  if (s.upcoming && s.date) return `1${padEnd(s.date)}`
  if (s.upcoming) return '2'
  return '3'
}

export const needsScreenCheck = (book) =>
  !book.screen?.checkedAt || Date.now() - book.screen.checkedAt >= SCREEN_STALE_MS
