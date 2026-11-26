export type PermissionName =
  | 'microphone'
  | 'camera'
  | 'location'
  | 'notifications'

export type PermissionStatus =
  | 'granted'
  | 'denied'
  | 'prompt'
  | 'unsupported'

export async function checkPermission(
  name: PermissionName,
): Promise<PermissionStatus> {
  if (!navigator.permissions) return 'unsupported'

  try {
    const permission = await navigator.permissions.query({
      name: name as PermissionName & PermissionDescriptor['name'],
    })

    return permission.state
  } catch {
    return 'unsupported'
  }
}

export async function requestMicrophone(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null

  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true })
  } catch {
    return null
  }
}

export async function requestCamera(): Promise<MediaStream | null> {
  if (!navigator.mediaDevices?.getUserMedia) return null

  try {
    return await navigator.mediaDevices.getUserMedia({ video: true })
  } catch {
    return null
  }
}
export async function requestLocation() {
  if (!navigator.geolocation) return false

  return new Promise<boolean>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      () => resolve(true),
      () => resolve(false),
      { timeout: 10000 }
    )
  })
}
export async function requestNotifications(): Promise<PermissionStatus> {
  if (!('Notification' in window)) return 'unsupported'

  try {
    const result = await Notification.requestPermission()
    return result === 'default' ? 'prompt' : result
  } catch {
    return 'unsupported'
  }
}

export function stopMedia(stream: MediaStream): void {
  stream.getTracks().forEach((track) => track.stop())
}
