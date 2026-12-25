import { Capacitor, registerPlugin } from '@capacitor/core'
import { recordSentinelEvent } from '../core/sentinel'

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
  // Propagate native read failures so the startup gate can fail closed.
  // Returning false here would silently disable an enabled app lock. A broken
  // WebView/native bridge must not leave the startup screen waiting forever.
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const r = await Promise.race([
      bio.isEnabled(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('The device lock check timed out.')), 8000)
      }),
    ])
    return r.enabled
  } finally {
    if (timeout) clearTimeout(timeout)
  }
}

export async function setBiometricEnabled(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await bio.setEnabled({ enabled })
}

export async function biometricAuthenticate(title = 'NOVA', subtitle = 'Unlock NOVA'): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return true
  recordSentinelEvent('app-diagnostic', 'Security gate: biometric authentication requested')
  try {
    await bio.authenticate({ title, subtitle })
    recordSentinelEvent('app-diagnostic', 'Security gate: biometric authentication succeeded')
    return true
  } catch {
    // Native APIs may reject for cancellation, lockout, or bridge failure. Keep
    // the reason generic so diagnostics never expose device or credential data.
    recordSentinelEvent('app-diagnostic', 'Security gate: biometric authentication did not complete')
    return false
  }
}
