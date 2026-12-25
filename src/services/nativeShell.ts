import { Capacitor, registerPlugin } from '@capacitor/core'

/**
 * Native shell bridge. Links and generated documents leave the WebView and
 * open in the real apps on the phone (PDF viewer, mail, WhatsApp, browser).
 */
type NovaShellPlugin = {
  openUrl(options: { url: string }): Promise<void>
  openFile(options: { name: string; mime: string; data: string }): Promise<void>
}

const NovaShell = registerPlugin<NovaShellPlugin>('NovaShell')

const MIME: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  html: 'text/html',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
}

const MAX_OPEN_BYTES = 20 * 1024 * 1024

export function mimeForFile(name: string): string {
  const ext = String(name ?? '').match(/\.([a-z0-9]{1,5})$/i)?.[1]?.toLowerCase() ?? ''
  return MIME[ext] || 'application/octet-stream'
}

export function isLocalFileUrl(url: string): boolean {
  return /^(blob:|data:)/i.test(url)
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }

  await NovaShell.openUrl({ url })
}

function dataUrlToBlob(url: string): Blob {
  const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(url)
  if (!match) throw new Error('The generated file data is invalid.')

  const mime = match[1] || 'application/octet-stream'
  const payload = match[3]
  if (match[2]) {
    if (payload.length > Math.ceil(MAX_OPEN_BYTES * 4 / 3) + 8) {
      throw new Error('That file is too large to open on this phone.')
    }
    const binary = atob(payload)
    if (binary.length > MAX_OPEN_BYTES) throw new Error('That file is too large to open on this phone.')
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: mime })
  }

  const decoded = decodeURIComponent(payload)
  if (new Blob([decoded]).size > MAX_OPEN_BYTES) throw new Error('That file is too large to open on this phone.')
  return new Blob([decoded], { type: mime })
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : '')
    }
    reader.onerror = () => reject(reader.error || new Error('The file could not be read.'))
    reader.readAsDataURL(blob)
  })
}

export async function openLocalFile(file: { name: string; url: string }): Promise<void> {
  if (!Capacitor.isNativePlatform()) {
    window.open(file.url, '_blank', 'noopener,noreferrer')
    return
  }

  const blob = /^data:/i.test(file.url)
    ? dataUrlToBlob(file.url)
    : await (async () => {
        const response = await fetch(file.url)
        if (!response.ok) throw new Error('The file is no longer available.')
        return response.blob()
      })()
  if (blob.size > MAX_OPEN_BYTES) throw new Error('That file is too large to open on this phone.')

  const data = await blobToBase64(blob)
  await NovaShell.openFile({
    name: file.name || 'nova-file',
    mime: blob.type || mimeForFile(file.name),
    data,
  })
}
