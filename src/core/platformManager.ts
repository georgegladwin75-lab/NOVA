export type Platform = 'android' | 'pc' | 'web'

export function detectPlatform(): Platform {
  const userAgent = navigator.userAgent.toLowerCase()

  if (/android/.test(userAgent)) {
    return 'android'
  }

  if (/windows|macintosh|linux/.test(userAgent)) {
    return 'pc'
  }

  return 'web'
}

export function getPlatformInfo() {
  return {
    platform: detectPlatform(),
    browser: navigator.userAgent,
    online: navigator.onLine,
    detectedAt: Date.now(),
  }
}