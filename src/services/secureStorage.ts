import { registerPlugin } from '@capacitor/core'
import { Capacitor } from '@capacitor/core'
import { getApiToken } from './api'

interface NovaSecureStoragePlugin {
  setSecret(options: { value: string }): Promise<void>
  activateOmniRoute(options: { novaToken: string }): Promise<{ configured: boolean }>
}

const secureStorage =
  registerPlugin<NovaSecureStoragePlugin>('NovaSecureStorage')

export async function saveOmniRouteSecret(value: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Secure OmniRoute storage requires the NOVA Android app.')
  }
  await secureStorage.setSecret({ value: value.trim() })
}

export async function activateOmniRoute(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false

  const novaToken = getApiToken()
  if (!novaToken) {
    throw new Error('Save the NOVA access token first.')
  }

  const result = await secureStorage.activateOmniRoute({ novaToken })
  return result.configured === true
}
