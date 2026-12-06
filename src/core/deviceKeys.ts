/**
 * Provider keys the user types on the phone. They stay in this device's WebView
 * storage, so the app can call Fish Audio and Tavily without a NOVA server.
 */
const STORAGE_KEYS = {
  groq: 'nova-groq-key',
  fish: 'nova-fish-key',
  tavily: 'nova-tavily-key',
  voice: 'nova-fish-voice',
} as const

export type DeviceKeyName = keyof typeof STORAGE_KEYS

export function getDeviceKey(name: DeviceKeyName): string {
  try {
    return localStorage.getItem(STORAGE_KEYS[name]) || ''
  } catch {
    return ''
  }
}

export function setDeviceKey(name: DeviceKeyName, value: string): void {
  const trimmed = value.trim()

  try {
    if (trimmed) localStorage.setItem(STORAGE_KEYS[name], trimmed)
    else localStorage.removeItem(STORAGE_KEYS[name])
  } catch {
    // Storage unavailable: the key simply stays unset.
  }
}

export function hasDeviceKey(name: DeviceKeyName): boolean {
  return Boolean(getDeviceKey(name))
}
