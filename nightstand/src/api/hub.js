// Client for the Nightstand hub API on the site's Cloudflare Worker
// (/api/hub…). Requests carry the hub key the user enters once per device.
const TOKEN_KEY = 'ns-hub-token'

export const getToken = () => localStorage.getItem(TOKEN_KEY) || ''
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t.trim())
export const clearToken = () => localStorage.removeItem(TOKEN_KEY)

export class HubAuthError extends Error {}

async function api(path, opts = {}) {
  const res = await fetch(`/api/hub${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${getToken()}`,
      ...opts.headers,
    },
  })
  if (res.status === 401) throw new HubAuthError('Wrong or missing hub key')
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Hub ${res.status}`)
  return data
}

export const fetchHub = () => api('')
export const putBook = (book) =>
  api(`/books/${encodeURIComponent(book.id)}`, { method: 'PUT', body: JSON.stringify(book) })
export const deleteBook = (id) =>
  api(`/books/${encodeURIComponent(id)}`, { method: 'DELETE' })
export const checkLibby = (title, author) =>
  api(`/libby?title=${encodeURIComponent(title)}&author=${encodeURIComponent(author || '')}`)
