import { handleLocalRequest } from '../core/localApi'

const ENV_API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')
const API_BASE_URL_KEY = 'nova-api-base-url'

export function getApiBaseUrl(): string {
  return (localStorage.getItem(API_BASE_URL_KEY) || ENV_API_BASE_URL).replace(/\/+$/, '')
}

export function setApiBaseUrl(value: string): void {
  const trimmed = value.trim()
  if (!trimmed) {
    localStorage.removeItem(API_BASE_URL_KEY)
    return
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Enter a valid server URL, including https:// or http://.')
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Server URL must use HTTP or HTTPS and cannot contain credentials, query parameters, or a fragment.')
  }

  localStorage.setItem(API_BASE_URL_KEY, parsed.toString().replace(/\/+$/, ''))
}

const DEFAULT_TIMEOUT_MS = 60000
const TOKEN_KEY = 'nova-token'

export function getApiToken(): string {
  return localStorage.getItem(TOKEN_KEY) || import.meta.env.VITE_NOVA_TOKEN || ''
}

export function setApiToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
}

export function apiUrl(path: string): string {
  return /^https?:\/\//.test(path) ? path : `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`
}

export async function apiFetch(
  path: string,
  options: RequestInit = {},
  _timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const endpoint = path.startsWith('/')
    ? path
    : `/${path}`

  // Phone-only runtime: never fall through to a separate NOVA server.
  const local = await handleLocalRequest(endpoint, options)
  if (local) return local
  return new Response(JSON.stringify({ error: 'This feature is not available in the phone-only NOVA build yet.' }), {
    status: 501,
    headers: { 'Content-Type': 'application/json' },
  })
}
