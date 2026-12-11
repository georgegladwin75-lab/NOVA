import { Capacitor, registerPlugin } from '@capacitor/core'

type SecureStoragePlugin = {
  get(options: { name: string }): Promise<{ value: string | null }>
  set(options: { name: string; value: string }): Promise<void>
  remove(options: { name: string }): Promise<void>
}

const NativeSecureStorage = registerPlugin<SecureStoragePlugin>('NovaSecureStorage')
const memory = new Map<string, string>()
let initialized = false
let initialization: Promise<void> | null = null

export const isNativeSecureStorageAvailable = () => Capacitor.isNativePlatform()

export async function initializeSecureStorage(names: string[]): Promise<void> {
  if (!Capacitor.isNativePlatform()) { initialized = true; return }
  if (initialized) return
  if (initialization) return initialization
  initialization = (async () => {
    for (const name of names) {
      const legacy = localStorage.getItem(name)
      try {
        const result = await NativeSecureStorage.get({ name })
        if (result.value !== null && result.value !== undefined) {
          memory.set(name, result.value)
          if (legacy !== null) localStorage.removeItem(name)
        } else if (legacy !== null) {
          await NativeSecureStorage.set({ name, value: legacy })
          memory.set(name, legacy)
          localStorage.removeItem(name)
        }
      } catch {
        // Do not silently fall back to plaintext on Android. A failed native
        // migration leaves the legacy entry untouched for recovery.
        throw new Error('NOVA could not unlock secure storage. Re-enter the affected key in Settings.')
      }
    }
    initialized = true
  })().finally(() => { initialization = null })
  return initialization
}

export function readSecureValue(name: string): string {
  if (Capacitor.isNativePlatform()) return memory.get(name) || ''
  try { return localStorage.getItem(name) || '' } catch { return '' }
}

export function writeSecureValue(name: string, value: string): void {
  if (Capacitor.isNativePlatform()) {
    if (value) {
      memory.set(name, value)
      void NativeSecureStorage.set({ name, value }).catch(() => {
        memory.delete(name)
      })
    } else {
      memory.delete(name)
      void NativeSecureStorage.remove({ name }).catch(() => {})
    }
    return
  }
  try {
    if (value) localStorage.setItem(name, value)
    else localStorage.removeItem(name)
  } catch {
    // Browser storage may be unavailable; caller still retains the in-memory value.
    if (value) memory.set(name, value)
    else memory.delete(name)
  }
}
