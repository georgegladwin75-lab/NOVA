import { Capacitor, registerPlugin } from '@capacitor/core'

export type NovaVisibleControl = {
  text: string
  description: string
  className: string
  clickable: boolean
  editable: boolean
  password: boolean
}

export type NovaVisibleScreen = {
  enabled: boolean
  available: boolean
  packageName?: string
  controls?: NovaVisibleControl[]
  truncated?: boolean
  message?: string
}

type NovaAppControlBridge = {
  getStatus(): Promise<{ enabled: boolean; settingsAction: string }>
  openAccessibilitySettings(): Promise<void>
  inspectActiveScreen(): Promise<NovaVisibleScreen>
  scrollActiveScreen(options: { direction: 'forward' | 'backward' }): Promise<{ enabled: boolean; success: boolean; direction?: string; message: string }>
  tapActiveControl(options: { label: string }): Promise<{ enabled: boolean; success: boolean; label?: string; message: string }>
  setActiveText(options: { label: string; value: string }): Promise<{ enabled: boolean; success: boolean; label?: string; message: string }>
  requestContactsPermission(): Promise<{ status: string }>
  findContacts(options: { query: string }): Promise<{ matches: { name: string; phoneNumbers: string[] }[]; count: number }>
}

const bridge = registerPlugin<NovaAppControlBridge>('NovaAppControl')

export async function getNovaAppControlStatus(): Promise<{ enabled: boolean; settingsAction: string }> {
  if (!Capacitor.isNativePlatform()) return { enabled: false, settingsAction: 'unsupported-on-web' }
  return bridge.getStatus()
}

export async function openNovaAccessibilitySettings(): Promise<void> {
  if (!Capacitor.isNativePlatform()) throw new Error('Android app control is only available in the NOVA Android app.')
  await bridge.openAccessibilitySettings()
}

export async function inspectNovaActiveApp(): Promise<NovaVisibleScreen> {
  if (!Capacitor.isNativePlatform()) throw new Error('Android app inspection is only available in the NOVA Android app.')
  return bridge.inspectActiveScreen()
}

export async function requestNovaContactsPermission(): Promise<{ status: string }> {
  if (!Capacitor.isNativePlatform()) throw new Error('Contacts lookup is only available in the NOVA Android app.')
  return bridge.requestContactsPermission()
}

export async function findNovaContacts(query: string): Promise<{ matches: { name: string; phoneNumbers: string[] }[]; count: number }> {
  if (!Capacitor.isNativePlatform()) throw new Error('Contacts lookup is only available in the NOVA Android app.')
  return bridge.findContacts({ query })
}

export async function scrollNovaActiveApp(direction: 'forward' | 'backward'): Promise<{ enabled: boolean; success: boolean; direction?: string; message: string }> {
  if (!Capacitor.isNativePlatform()) throw new Error('App scrolling is only available in the NOVA Android app.')
  return bridge.scrollActiveScreen({ direction })
}

export async function tapNovaActiveControl(label: string): Promise<{ enabled: boolean; success: boolean; label?: string; message: string }> {
  if (!Capacitor.isNativePlatform()) throw new Error('App interaction is only available in the NOVA Android app.')
  return bridge.tapActiveControl({ label })
}

export async function setNovaActiveText(label: string, value: string): Promise<{ enabled: boolean; success: boolean; label?: string; message: string }> {
  if (!Capacitor.isNativePlatform()) throw new Error('App text entry is only available in the NOVA Android app.')
  return bridge.setActiveText({ label, value })
}
