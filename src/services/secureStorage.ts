import { Capacitor, registerPlugin } from '@capacitor/core'

type SecureStoragePlugin = {
  get(options: { name: string }): Promise<{ value: string | null }>
  set(options: { name: string; value: string }): Promise<void>
  remove(options: { name: string }): Promise<void>
}

const NativeSecureStorage = registerPlugin<SecureStoragePlugin>('NovaSecureStorage')
const memory = new Map<string, string>()
const initializedNames = new Set<string>()
let initialization: Promise<void> = Promise.resolve()

export const isNativeSecureStorageAvailable = () => Capacitor.isNativePlatform()

export function initializeSecureStorage(names: string[]): Promise<void> {
  initialization = initialization.catch(() => {}).then(async () => {
    for (const name of names) {
      if (initializedNames.has(name)) continue
      if (!Capacitor.isNativePlatform()) {
        try {
          const value = localStorage.getItem(name)
          if (value !== null) memory.set(name, value)
        } catch { /* Browser storage may be unavailable. */ }
        initializedNames.add(name)
        continue
      }
      let legacy: string | null = null
      try { legacy = localStorage.getItem(name) } catch { legacy = null }
      try {
        const result = await NativeSecureStorage.get({ name })
        if (result.value !== null && result.value !== undefined) {
          memory.set(name, result.value)
          if (legacy !== null) { try { localStorage.removeItem(name) } catch { /* encrypted copy is authoritative */ } }
        } else if (legacy !== null) {
          await NativeSecureStorage.set({ name, value: legacy })
          memory.set(name, legacy)
          try { localStorage.removeItem(name) } catch { /* encrypted copy is authoritative */ }
        }
        initializedNames.add(name)
      } catch {
        throw new Error('NOVA could not unlock secure storage. Re-enter the affected key in Settings.')
      }
    }
  })
  return initialization
}

export function readSecureValue(name: string): string {
  if (Capacitor.isNativePlatform()) return memory.get(name) || ''
  try { return localStorage.getItem(name) || memory.get(name) || '' } catch { return memory.get(name) || '' }
}

export async function writeSecureValue(name: string, value: string): Promise<void> {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name)) throw new Error('Invalid secure-storage key.')
  await initializeSecureStorage([name])
  if (Capacitor.isNativePlatform()) {
    try {
      if (value) await NativeSecureStorage.set({ name, value })
      else await NativeSecureStorage.remove({ name })
      if (value) memory.set(name, value)
      else memory.delete(name)
    } catch {
      throw new Error('NOVA could not save this value in Android secure storage. Nothing was reported as saved.')
    }
    return
  }
  try {
    if (value) localStorage.setItem(name, value)
    else localStorage.removeItem(name)
    if (value) memory.set(name, value)
    else memory.delete(name)
  } catch {
    throw new Error('Browser storage is unavailable. This value was not saved.')
  }
}
