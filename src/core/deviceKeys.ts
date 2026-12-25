import { Capacitor, registerPlugin } from '@capacitor/core'

const LEGACY_KEYS = {
  groq: 'nova-groq-key',
  nvidia: 'nova-nvidia-key',
  fish: 'nova-fish-key',
  tavily: 'nova-tavily-key',
  voice: 'nova-fish-voice',
} as const

export type DeviceKeyName = keyof typeof LEGACY_KEYS
export type DeviceKeys = Record<DeviceKeyName, string>

type SecureStoragePlugin = {
  getAll(): Promise<{ values: Partial<DeviceKeys> }>
  setAll(options: { values: DeviceKeys }): Promise<void>
  removeAll(): Promise<void>
}

const SecureStorage = registerPlugin<SecureStoragePlugin>('NovaSecureStorage')
const EMPTY_KEYS: DeviceKeys = { groq: '', nvidia: '', fish: '', tavily: '', voice: '' }
let cachedKeys: DeviceKeys | null = null
let loadPromise: Promise<DeviceKeys> | null = null

function nativeStorageAvailable(): boolean {
  return Capacitor.getPlatform() === 'android'
}

/**
 * Reads the Android Keystore-backed vault. On the first upgraded launch,
 * migrate any legacy WebView values into the vault before deleting plaintext.
 */
export async function getDeviceKeys(): Promise<DeviceKeys> {
  if (cachedKeys) return { ...cachedKeys }
  if (!nativeStorageAvailable()) return { ...EMPTY_KEYS }
  if (loadPromise) return loadPromise

  loadPromise = (async () => {
    const result = await SecureStorage.getAll()
    const values: DeviceKeys = { ...EMPTY_KEYS, ...result.values }
    const legacy: Partial<DeviceKeys> = {}
    for (const name of Object.keys(LEGACY_KEYS) as DeviceKeyName[]) {
      const oldValue = localStorage.getItem(LEGACY_KEYS[name]) || ''
      if (!values[name] && oldValue) legacy[name] = oldValue
    }

    if (Object.keys(legacy).length) {
      const migrated = { ...values, ...legacy }
      await SecureStorage.setAll({ values: migrated })
      cachedKeys = migrated
    } else {
      cachedKeys = values
    }

    // Delete legacy plaintext only after the secure read/migration succeeded.
    for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key)
    return { ...cachedKeys }
  })()

  try {
    return await loadPromise
  } finally {
    loadPromise = null
  }
}

export async function setDeviceKeys(values: DeviceKeys): Promise<void> {
  if (!nativeStorageAvailable()) throw new Error('Encrypted Android storage is available only inside the NOVA Android app.')
  const clean: DeviceKeys = {
    groq: values.groq.trim(),
    nvidia: values.nvidia.trim(),
    fish: values.fish.trim(),
    tavily: values.tavily.trim(),
    voice: values.voice.trim(),
  }
  await SecureStorage.setAll({ values: clean })
  for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key)
  cachedKeys = clean
}

export async function clearDeviceKeys(): Promise<void> {
  if (!nativeStorageAvailable()) throw new Error('Encrypted Android storage is available only inside the NOVA Android app.')
  await SecureStorage.removeAll()
  for (const key of Object.values(LEGACY_KEYS)) localStorage.removeItem(key)
  cachedKeys = { ...EMPTY_KEYS }
}
