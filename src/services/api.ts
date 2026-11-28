import { Capacitor } from '@capacitor/core'
import { resolveApiBaseUrl } from '../core/apiBaseUrl'

const API_BASE_URL = resolveApiBaseUrl(
  Capacitor.isNativePlatform(),
  import.meta.env.VITE_API_BASE_URL
)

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
  return /^https?:\/\//.test(path) ? path : `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`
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

    return await fetch(`${API_BASE_URL}${endpoint}`, {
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
