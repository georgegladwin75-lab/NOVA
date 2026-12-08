// Cross-app context capture: reads text shared into NOVA via a URL parameter
// or the clipboard, so other apps can hand content to NOVA.

const KEY = 'nova-shared-context'

export function captureSharedContext(): string {
  try {
    const params = new URLSearchParams(window.location.search)
    const shared = params.get('shared') || params.get('text') || ''
    if (shared) {
      sessionStorage.setItem(KEY, shared)
      return shared
    }
    return sessionStorage.getItem(KEY) || ''
  } catch {
    return ''
  }
}

export function consumeSharedContext(): string {
  try {
    const value = sessionStorage.getItem(KEY) || ''
    sessionStorage.removeItem(KEY)
    return value
  } catch {
    return ''
  }
}

export async function readClipboardText(): Promise<string> {
  try {
    return await navigator.clipboard.readText()
  } catch {
    return ''
  }
}

export function clearSharedContext(): void {
  try {
    sessionStorage.removeItem(KEY)
  } catch {
    // ignore
  }
}