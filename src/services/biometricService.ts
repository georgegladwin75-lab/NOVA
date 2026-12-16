import { Capacitor, registerPlugin } from '@capacitor/core'

interface NovaBiometricPlugin {
  isAvailable(): Promise<{ available: boolean; code: number }>
  isEnabled(): Promise<{ enabled: boolean }>
  setEnabled(options: { enabled: boolean }): Promise<void>
  authenticate(options?: { title?: string; subtitle?: string }): Promise<void>
}

const bio = registerPlugin<NovaBiometricPlugin>('NovaBiometric')

export async function isBiometricAvailable(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const r = await bio.isAvailable()
    return r.available
  } catch {
    return false
  }
}

export async function isBiometricEnabled(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const r = await bio.isEnabled()
    return r.enabled
  } catch {
    return false
  }
}

export async function setBiometricEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await bio.setEnabled({ enabled })
}

export async function biometricAuthenticate(title = 'NOVA', subtitle = 'Unlock NOVA'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  try {
    await bio.authenticate({ title, subtitle })
    return true
  } catch {
    return false
  }
}
