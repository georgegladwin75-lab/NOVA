import { handleLocalRequest } from '../core/localApi'
import { initializeSecureStorage, readSecureValue, writeSecureValue } from './secureStorage'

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

export async function initializeApiTokenStorage(): Promise<void> {
  await initializeSecureStorage([TOKEN_KEY])
}

export function getApiToken(): string {
  return readSecureValue(TOKEN_KEY) || import.meta.env.VITE_NOVA_TOKEN || ''
}

export async function setApiToken(token: string): Promise<void> {
  await writeSecureValue(TOKEN_KEY, token.trim())
}

export function apiUrl(path: string): string {
  return /^https?:\/\//.test(path) ? path : `${getApiBaseUrl()}${path.startsWith('/') ? path : `/${path}`}`
}

export async function apiFetch(
  path: string,
  options: RequestInit = {},
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Response> {
  await initializeApiTokenStorage()
  const endpoint = path.startsWith('/')
    ? path
    : `/${path}`

  // With no NOVA server configured, this device answers what the in-app core
  // owns and the rest still goes to the network.
  const configuredBaseUrl = getApiBaseUrl()
  if (!configuredBaseUrl) {
    const local = await handleLocalRequest(endpoint, options)
    if (local) return local
    throw new Error(
      'NOVA online services are not configured. Add your deployed NOVA server URL in Settings, or switch to Local mode for on-phone AI.'
    )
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

    return await fetch(`${configuredBaseUrl}${endpoint}`, {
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
