import { initializeSecureStorage, readSecureValue, writeSecureValue } from '../services/secureStorage'

const STORAGE_KEYS = {
  groq: 'nova-groq-key',
  fish: 'nova-fish-key',
  tavily: 'nova-tavily-key',
  voice: 'nova-fish-voice',
} as const

export type DeviceKeyName = keyof typeof STORAGE_KEYS

export async function initializeDeviceKeys(): Promise<void> {
  await initializeSecureStorage(Object.values(STORAGE_KEYS))
}

export function getDeviceKey(name: DeviceKeyName): string {
  return readSecureValue(STORAGE_KEYS[name])
}

export async function setDeviceKey(name: DeviceKeyName, value: string): Promise<void> {
  await writeSecureValue(STORAGE_KEYS[name], value.trim())
}

export function hasDeviceKey(name: DeviceKeyName): boolean {
  return Boolean(getDeviceKey(name))
}
