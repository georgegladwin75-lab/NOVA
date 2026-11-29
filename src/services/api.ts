import { Capacitor } from '@capacitor/core'
import { resolveApiBaseUrl, validateApiBaseUrl } from '../core/apiBaseUrl'

const API_BASE_URL = resolveApiBaseUrl(
  Capacitor.isNativePlatform(),
  import.meta.env.VITE_API_BASE_URL
)
const API_URL_KEY = 'nova-api-base-url'

export function getApiBaseUrl(): string {
  return (localStorage.getItem(API_URL_KEY) || API_BASE_URL).replace(/\/+$/, '')
}

export function setApiBaseUrl(value: string): void {
  const clean = validateApiBaseUrl(value)
  if (!clean) localStorage.removeItem(API_URL_KEY)
  else localStorage.setItem(API_URL_KEY, clean)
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

    return await fetch(`${getApiBaseUrl()}${endpoint}`, {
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
