import { Capacitor, registerPlugin } from '@capacitor/core'

export type PermissionName = 'microphone' | 'camera' | 'location' | 'notifications'
export type PermissionStatus = 'granted' | 'denied' | 'prompt' | 'unsupported'

interface NovaPermissionsPlugin {
  getStatuses(): Promise<Record<PermissionName, PermissionStatus>>
  requestPermission(options: { name: PermissionName }): Promise<{ status: PermissionStatus }>
}
const nativePermissions = registerPlugin<NovaPermissionsPlugin>('NovaPermissions')

export async function checkPermission(name: PermissionName): Promise<PermissionStatus> {
  if (Capacitor.isNativePlatform()) {
    try { return (await nativePermissions.getStatuses())[name] ?? 'unsupported' }
    catch { return 'unsupported' }
  }
  if (name === 'notifications' && 'Notification' in window) {
    const state = Notification.permission
    return state === 'default' ? 'prompt' : state
  }
  if (!navigator.permissions) return 'unsupported'
  try {
    const permission = await navigator.permissions.query({ name: name as PermissionName & PermissionDescriptor['name'] })
    return permission.state
  } catch { return 'unsupported' }
}

export async function requestDevicePermission(name: PermissionName): Promise<PermissionStatus> {
  if (Capacitor.isNativePlatform()) {
    const result = await nativePermissions.requestPermission({ name })
    return result.status
  }
  if (name === 'microphone') {
    const stream = await requestMicrophone()
    if (!stream) return 'denied'
    stream.getTracks().forEach(track => track.stop())
    return 'granted'
  }
  if (name === 'camera') {
    const stream = await requestCamera()
    if (!stream) return 'denied'
    stream.getTracks().forEach(track => track.stop())
    return 'granted'
  }
  if (name === 'location') return (await requestLocation()) ? 'granted' : 'denied'
  return requestNotifications()
}
export async function requestMicrophone(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null
  try { return await navigator.mediaDevices.getUserMedia({ audio: true }) } catch { return null }
}
export async function requestCamera(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null
  try { return await navigator.mediaDevices.getUserMedia({ video: true }) } catch { return null }
}
export async function requestLocation(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const result = await nativePermissions.requestPermission({ name: 'location' })
      if (result.status !== 'granted') return false
    } catch { return false }
  }
  if (!navigator.geolocation) return Capacitor.isNativePlatform()
  return new Promise<boolean>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(true),
      () => resolve(false),
      { timeout: 10000, enableHighAccuracy: false },
    )
  })
}
export async function requestNotifications(): Promise<PermissionStatus> {
  if (Capacitor.isNativePlatform()) {
    try { return (await nativePermissions.requestPermission({ name: 'notifications' })).status }
    catch { return 'unsupported' }
  }
  if (!('Notification' in window)) return 'unsupported'
  try {
    const result = await Notification.requestPermission()
    return result === 'default' ? 'prompt' : result
  } catch { return 'unsupported' }
}
export function stopMedia(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}
