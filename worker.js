const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
}

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  })
}

// ── Nightstand hub ─────────────────────────────────────────────────────────
// One personal list of books (wishlist / owned / reading / read) plus a record
// of which outside services have been updated. Gated by a bearer token stored
// as the NS_TOKEN Worker secret.
const HUB_KEY = 'ns:hub'
const LIBBY_LIBRARY = 'saclibrary'   // Sacramento Public Library
const LIBBY_STALE_MS = 20 * 60 * 60 * 1000
const LIBBY_PER_RUN = 40   // stay well under the Worker subrequest limit

function hubAuthorized(request, env) {
  if (!env.NS_TOKEN) return false
  return request.headers.get('Authorization') === `Bearer ${env.NS_TOKEN}`
}

async function loadHub(env) {
  return JSON.parse(await env.VOTES.get(HUB_KEY) || '{"books":[]}')
}

async function saveHub(env, hub) {
  hub.updatedAt = Date.now()
  await env.VOTES.put(HUB_KEY, JSON.stringify(hub))
}

function normText(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

function libbySummary(item) {
  if (!item) return null
  return {
    id: item.id,
    title: item.title,
    available: !!item.isAvailable,
    copies: item.ownedCopies ?? null,
    availableCopies: item.availableCopies ?? null,
    holds: item.holdsCount ?? null,
    waitDays: item.isAvailable ? 0 : (item.estimatedWaitDays ?? null),
    url: `https://libbyapp.com/library/${LIBBY_LIBRARY}/search/query-${encodeURIComponent(item.title)}/page-1/${item.id}`,
  }
}

// Search the library's Libby catalog and pick the best ebook + audiobook
// edition of this title by this author.
async function libbyLookup(title, author) {
  const mainTitle = String(title).split(/[:(]/)[0].trim()
  const lastName = normText(author).split(' ').pop() || ''
  const query = `${mainTitle} ${lastName}`.trim()
  const res = await fetch(`https://thunder.api.overdrive.com/v2/libraries/${LIBBY_LIBRARY}/media?query=${encodeURIComponent(query)}&perPage=24`)
  if (!res.ok) throw new Error(`Libby ${res.status}`)
  const items = (await res.json()).items || []

  const want = normText(mainTitle)
  const scored = items
    .filter(i => i.isOwned !== false)
    .filter(i => !lastName || (i.creators || []).some(c => normText(c.name).includes(lastName)))
    .map(i => {
      const got = normText(String(i.title).split(/[:(]/)[0])
      const score = got === want ? 2 : (want && (got.startsWith(want) || want.startsWith(got))) ? 1 : 0
      return { i, score }
    })
    .filter(x => x.score > 0)

  const best = (type) => scored
    .filter(x => x.i.type?.id === type)
    .sort((a, b) =>
      b.score - a.score ||
      Number(b.i.isAvailable) - Number(a.i.isAvailable) ||
      (a.i.estimatedWaitDays ?? 9999) - (b.i.estimatedWaitDays ?? 9999))[0]?.i

  return {
    checkedAt: Date.now(),
    library: LIBBY_LIBRARY,
    ebook: libbySummary(best('ebook')),
    audiobook: libbySummary(best('audiobook')),
  }
}

// Daily: refresh Libby availability for the stalest wishlist books.
async function refreshWishlistLibby(env) {
  const hub = await loadHub(env)
  let changed = false
  const due = hub.books
    .filter(b => b.shelf === 'wishlist')
    .filter(b => !b.libby?.checkedAt || Date.now() - b.libby.checkedAt >= LIBBY_STALE_MS)
    .sort((a, b) => (a.libby?.checkedAt || 0) - (b.libby?.checkedAt || 0))
    .slice(0, LIBBY_PER_RUN)
  for (const book of due) {
    try {
      book.libby = await libbyLookup(book.title, book.authors?.[0])
      changed = true
    } catch (e) {
      console.log('libby refresh failed', book.title, e.message)
    }
  }
  if (changed) await saveHub(env, hub)
}

async function handleHub(request, env, url) {
  if (!env.NS_TOKEN) return json({ error: 'NS_TOKEN secret is not set on the Worker' }, 503)
  if (!hubAuthorized(request, env)) return json({ error: 'unauthorized' }, 401)

  // GET /api/hub[?since=updatedAt] → the whole list, or {unchanged} if not newer
  if (url.pathname === '/api/hub' && request.method === 'GET') {
    const hub = await loadHub(env)
    const since = Number(url.searchParams.get('since'))
    if (since && hub.updatedAt === since) return json({ unchanged: true, updatedAt: since })
    return json(hub)
  }

  // POST /api/hub/batch {upserts: [book], deletes: [id]} → one KV write for many
  // changes (KV allows ~1 write/sec per key, so the client batches its saves).
  if (url.pathname === '/api/hub/batch' && request.method === 'POST') {
    const { upserts = [], deletes = [] } = await request.json()
    const hub = await loadHub(env)
    const byId = new Map(hub.books.map(b => [b.id, b]))
    const now = Date.now()
    for (const book of upserts) {
      if (!book?.id || !book.title) continue
      if (!byId.has(book.id)) hub.books.unshift(book)
      byId.set(book.id, { ...book, updatedAt: now })
    }
    for (const id of deletes) byId.delete(id)
    // keep existing order (new books were unshifted to the front)
    const seen = new Set()
    hub.books = hub.books.map(b => b.id).filter(id => byId.has(id) && !seen.has(id) && seen.add(id)).map(id => byId.get(id))
    await saveHub(env, hub)
    return json({ ok: true, updatedAt: hub.updatedAt, count: hub.books.length })
  }

  // GET /api/hub/libby?title=&author= → availability at the library
  if (url.pathname === '/api/hub/libby' && request.method === 'GET') {
    const title = url.searchParams.get('title')
    if (!title) return json({ error: 'missing title' }, 400)
    try {
      return json(await libbyLookup(title, url.searchParams.get('author') || ''))
    } catch (e) {
      return json({ error: e.message }, 502)
    }
  }

  return json({ error: 'not found' }, 404)
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refreshWishlistLibby(env))
  },

  async fetch(request, env) {
    const url = new URL(request.url)

    // Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS })
    }

    // ── GET /api/votes ─────────────────────────────────────────────────────
    if (url.pathname === '/api/votes' && request.method === 'GET') {
      const [tuesday, drink, kevin, customDrinks] = await Promise.all([
        env.VOTES.get('tuesday_votes'),
        env.VOTES.get('drink_votes'),
        env.VOTES.get('kevin_votes'),
        env.VOTES.get('custom_drinks'),
      ])
      return json({
        tuesday: JSON.parse(tuesday || '{}'),
        drink: JSON.parse(drink || '{}'),
        kevin: JSON.parse(kevin || '{}'),
        customDrinks: JSON.parse(customDrinks || '[]'),
      })
    }

    // ── POST /api/vote ──────────────────────────────────────────────────────
    if (url.pathname === '/api/vote' && request.method === 'POST') {
      const { type, person, choice } = await request.json()
      if (!type || !person) return json({ error: 'missing fields' }, 400)
      const key = type + '_votes'
      const existing = JSON.parse(await env.VOTES.get(key) || '{}')
      if (choice === null) {
        delete existing[person]   // null choice = remove vote
      } else {
        existing[person] = choice
      }
      await env.VOTES.put(key, JSON.stringify(existing))
      return json({ ok: true })
    }

    // ── POST /api/custom-drink ──────────────────────────────────────────────
    if (url.pathname === '/api/custom-drink' && request.method === 'POST') {
      const { name, person } = await request.json()
      if (!name) return json({ error: 'missing name' }, 400)
      const existing = JSON.parse(await env.VOTES.get('custom_drinks') || '[]')
      const id = 'custom-' + Date.now()
      existing.push({ id, icon: '🍸', name, desc: `Nominated by ${person || 'someone'}` })
      await env.VOTES.put('custom_drinks', JSON.stringify(existing))
      return json({ ok: true, id })
    }

    // ── Base Camp shared state (GET) ────────────────────────────────────────
    if (url.pathname === '/api/camp/state' && request.method === 'GET') {
      const stored = await env.VOTES.get('camp:state')
      return json(stored ? JSON.parse(stored) : {})
    }

    // ── Base Camp shared state (POST, last-write-wins with a rev guard) ──────
    if (url.pathname === '/api/camp/state' && request.method === 'POST') {
      const incoming = await request.json()
      const stored = JSON.parse(await env.VOTES.get('camp:state') || 'null')
      if (stored && incoming.rev != null && incoming.rev < (stored.rev || 0)) {
        return json({ conflict: true, state: stored })   // someone saved newer
      }
      const rev = (stored?.rev || 0) + 1
      const doc = { ...incoming, rev, updatedAt: Date.now() }
      await env.VOTES.put('camp:state', JSON.stringify(doc))
      return json({ ok: true, rev })
    }

    // ── Gift Ledger (private; same key as the Nightstand hub) ──────────────
    if (url.pathname === '/api/gifts/state') {
      if (!env.NS_TOKEN) return json({ error: 'NS_TOKEN secret is not set on the Worker' }, 503)
      if (!hubAuthorized(request, env)) return json({ error: 'unauthorized' }, 401)
      if (request.method === 'GET') {
        return json(JSON.parse(await env.VOTES.get('gifts:state') || '{"recipients":[],"gifts":[],"rev":0}'))
      }
      if (request.method === 'POST') {
        const incoming = await request.json()
        if (!Array.isArray(incoming?.recipients) || !Array.isArray(incoming?.gifts)) {
          return json({ error: 'bad document' }, 400)
        }
        const stored = JSON.parse(await env.VOTES.get('gifts:state') || 'null')
        if (stored && (incoming.rev || 0) < (stored.rev || 0)) {
          return json({ conflict: true, state: stored })   // another device saved newer
        }
        const rev = (stored?.rev || 0) + 1
        await env.VOTES.put('gifts:state', JSON.stringify({ ...incoming, rev, savedAt: Date.now() }))
        return json({ ok: true, rev })
      }
    }

    // ── Nightstand hub ──────────────────────────────────────────────────────
    if (url.pathname.startsWith('/api/hub')) {
      return handleHub(request, env, url)
    }

    // ── SPA fallback for the React apps ─────────────────────────────────────
    const spa = url.pathname.match(/^\/(cocktail-bar|nightstand|base-camp|gifts)\//)
    if (spa && !url.pathname.match(/\.[a-zA-Z0-9]+$/)) {
      const rewritten = new URL(request.url)
      // Fetch the directory URL, not /index.html: the assets layer 307-redirects
      // /x/index.html → /x/, which would bounce every deep link to the app root.
      rewritten.pathname = `/${spa[1]}/`
      return env.ASSETS.fetch(new Request(rewritten.toString(), request))
    }

    return env.ASSETS.fetch(request)
  },
}
