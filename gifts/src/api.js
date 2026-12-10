// Talks to the site Worker (/api/gifts/state), using the same private key as
// the Nightstand hub (stored per device).
const TOKEN_KEY = 'ns-hub-token'

export const getToken = () => localStorage.getItem(TOKEN_KEY) || ''
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t.trim())
export const clearToken = () => localStorage.removeItem(TOKEN_KEY)

export class AuthError extends Error {}

async function req(opts = {}) {
  let res
  try {
    res = await fetch('/api/gifts/state', {
      ...opts,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getToken()}` },
    })
  } catch {
    return null // offline / worker unreachable
  }
  if (res.status === 401) throw new AuthError('Wrong or missing key')
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Server ${res.status}`)
  return data
}

export const loadState = () => req()
export const saveState = (doc) => req({ method: 'POST', body: JSON.stringify(doc) })
