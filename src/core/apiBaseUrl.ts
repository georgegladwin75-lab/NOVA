export const DEFAULT_NATIVE_API_BASE_URL = 'https://nova-backend-9621.onrender.com'

export function resolveApiBaseUrl(isNative: boolean, configuredBaseUrl?: string): string {
  const configured = String(configuredBaseUrl || '').trim()
  const selected = configured || (isNative ? DEFAULT_NATIVE_API_BASE_URL : '')
  return selected.replace(/\/+$/, '')
}
