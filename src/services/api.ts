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
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  const endpoint = path.startsWith('/')
    ? path
    : `/${path}`

  // The Android app owns its local API. Always give the in-app backend first
  // refusal, even if an old external server URL remains saved in Settings.
  // Only routes the app does not implement may fall through to that server.
  const local = await handleLocalRequest(endpoint, options)
  if (local) return local

  const baseUrl = getApiBaseUrl()
  if (!baseUrl) {
    throw new Error('This NOVA feature is not available in the in-app backend yet. No external server is configured.')
  }

  const controller = new AbortController()
  const externalSignal = options.signal

  let timedOut = false

  const abortFromCaller = () => {
    controller.abort(externalSignal?.reason)
  }

  if (externalSignal?.aborted) {
    abortFromCaller()
  } else {
    externalSignal?.addEventListener(
      'abort',
      abortFromCaller,
      { once: true }
    )
  }

  const timeout = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  try {
    const headers = new Headers(options.headers)
    const token = getApiToken()
    if (token) headers.set('x-nova-token', token)

    return await fetch(`${baseUrl}${endpoint}`, {
      ...options,
      headers,
      signal: controller.signal,
    })
  } catch (error) {
    if (timedOut) {
      throw new Error(
        'NOVA server request timed out. Please try again.'
      )
    }

    if (externalSignal?.aborted) {
      throw error
    }

    if (error instanceof TypeError) {
      throw new Error(
        'Cannot connect to NOVA server. Check your internet connection.'
      )
    }

    throw error
  } finally {
    clearTimeout(timeout)

    externalSignal?.removeEventListener(
      'abort',
      abortFromCaller
    )
  }
}
