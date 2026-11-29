export const DEFAULT_NATIVE_API_BASE_URL = ''

export function resolveApiBaseUrl(isNative: boolean, configuredBaseUrl?: string): string {
  const configured = String(configuredBaseUrl || '').trim()
  // Never hard-code a third-party deployment. Native builds must use an
  // explicitly configured self-hosted endpoint; web builds remain same-origin.
  const selected = configured || (isNative ? DEFAULT_NATIVE_API_BASE_URL : '')
  return selected.replace(/\/+$/, '')
}

export function validateApiBaseUrl(value: string): string {
  const clean = String(value || '').trim().replace(/\/+$/, '')
  if (!clean) return ''

  let parsed: URL
  try { parsed = new URL(clean) } catch { throw new Error('Enter a valid server URL.') }

  if (!['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Use a plain HTTP or HTTPS server address, without credentials or extra parameters.')
  }

  const host = parsed.hostname.toLowerCase()
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1', '::ffff:127.0.0.1'].includes(host)
  if (parsed.protocol === 'http:' && !loopback) {
    throw new Error('Use HTTPS for NOVA servers on Wi-Fi or over the internet.')
  }

  return clean
}
