export const DEFAULT_NATIVE_API_BASE_URL = ''

export function resolveApiBaseUrl(isNative: boolean, configuredBaseUrl?: string): string {
  const configured = String(configuredBaseUrl || '').trim()
  // Never hard-code a third-party deployment. Native builds must use an
  // explicitly configured self-hosted endpoint; web builds remain same-origin.
  const selected = configured || (isNative ? DEFAULT_NATIVE_API_BASE_URL : '')
  return selected.replace(/\/+$/, '')
}
