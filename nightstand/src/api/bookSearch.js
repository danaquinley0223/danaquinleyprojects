// Multi-result book search for adding to the hub. Open Library first (no rate
// limits), Google Books as a fallback.
const OL = 'https://openlibrary.org/search.json'
const GB = 'https://www.googleapis.com/books/v1/volumes'

function slug(s) {
  return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
}

const pickIsbn = (list = []) =>
  list.find(i => /^97[89]\d{10}$/.test(i)) || list.find(i => /^\d{9}[\dX]$/i.test(i)) || ''

// Turn whatever was shared from the phone (a title, or a Goodreads / Amazon /
// StoryGraph / Kobo link) into a search query.
export function queryFromShared(text) {
  const s = String(text || '').trim()
  if (!/^https?:\/\//i.test(s)) return s
  try {
    const u = new URL(s)
    const isbn = u.pathname.match(/(?:^|\/)(97[89]\d{10}|\d{9}[\dX])(?:\/|$)/i)
    if (isbn) return isbn[1]
    const words = u.pathname.split('/')
      .filter(seg => /[a-z]{3,}/i.test(seg) && !/^[0-9a-f-]+$/i.test(seg)) // skip IDs (hex / uuids)
      .filter(seg => !/^(book|books|show|dp|gp|product|ebook|audiobook|us|en|en-us|p|browse)$/i.test(seg))
      .sort((a, b) => b.length - a.length)[0] || ''
    // A link with no title in it (e.g. StoryGraph's uuid URLs) → nothing to search.
    return words.replace(/^\d+[-.]?/, '').replace(/-\d+$/, '').replace(/[-_+.]+/g, ' ').trim()
  } catch {
    return s
  }
}

async function searchOpenLibrary(q) {
  const isbn = q.replace(/[-\s]/g, '')
  const param = /^(97[89])?\d{9}[\dX]$/i.test(isbn) ? `isbn=${isbn}` : `q=${encodeURIComponent(q)}`
  const res = await fetch(`${OL}?${param}&limit=10&fields=key,title,subtitle,author_name,cover_i,number_of_pages_median,isbn,first_publish_year`)
  if (!res.ok) throw new Error(`Open Library ${res.status}`)
  return ((await res.json()).docs || []).map(d => ({
    title: d.title,
    authors: d.author_name?.slice(0, 3) || [],
    isbn: pickIsbn(d.isbn),
    coverUrl: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
    pageCount: d.number_of_pages_median || null,
    publishedDate: d.first_publish_year ? String(d.first_publish_year) : null,
  }))
}

async function searchGoogle(q) {
  const res = await fetch(`${GB}?q=${encodeURIComponent(q)}&maxResults=10`)
  if (!res.ok) throw new Error(`Google Books ${res.status}`)
  return ((await res.json()).items || []).map(({ volumeInfo: v = {} }) => ({
    title: v.title,
    authors: v.authors || [],
    isbn: pickIsbn((v.industryIdentifiers || []).map(i => i.identifier)),
    coverUrl: v.imageLinks?.thumbnail?.replace(/^http:/, 'https:') || null,
    pageCount: v.pageCount || null,
    publishedDate: v.publishedDate?.slice(0, 4) || null,
  }))
}

export async function searchBooks(q) {
  let results = []
  try { results = await searchOpenLibrary(q) } catch { /* fall through */ }
  if (!results.length) results = await searchGoogle(q)
  // One entry per title+author
  const seen = new Set()
  return results.filter(r => r.title).filter(r => {
    const key = slug(`${r.title}-${r.authors[0] || ''}`)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  }).map(r => ({ ...r, id: slug(`${r.title}-${r.authors[0] || ''}`) }))
}
