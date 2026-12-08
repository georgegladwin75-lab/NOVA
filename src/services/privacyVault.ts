// Local encrypted vault (WebCrypto AES-GCM) and a redaction helper.

const KEY = 'nova-vault'
const ITERATIONS = 100_000

type VaultRecord = {
  name: string
  iv: string
  cipher: string
}

function toB64(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary)
}

function fromB64(value: string): Uint8Array {
  const binary = atob(value)
  return Uint8Array.from(binary, (c) => c.charCodeAt(0))
}

async function deriveKey(passphrase: string, salt: BufferSource): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase) as BufferSource,
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

function loadVault(): Record<string, VaultRecord> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || '{}')
    return raw && typeof raw === 'object' ? raw : {}
  } catch {
    return {}
  }
}

function saveVault(vault: Record<string, VaultRecord>): void {
  localStorage.setItem(KEY, JSON.stringify(vault))
}

export async function saveSecret(name: string, value: string, passphrase: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(passphrase, salt)
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(value))
  const vault = loadVault()
  vault[name] = {
    name,
    iv: `${toB64(salt)}.${toB64(iv)}`,
    cipher: toB64(new Uint8Array(cipher)),
  }
  saveVault(vault)
}

export async function getSecret(name: string, passphrase: string): Promise<string | null> {
  const record = loadVault()[name]
  if (!record) return null
  const [saltB64, ivB64] = record.iv.split('.')
  const key = await deriveKey(passphrase, fromB64(saltB64) as BufferSource)
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(ivB64) as BufferSource },
      key,
      fromB64(record.cipher) as BufferSource
    )
    return new TextDecoder().decode(plain)
  } catch {
    return null
  }
}

export function listSecretNames(): string[] {
  return Object.keys(loadVault())
}

export function deleteSecret(name: string): void {
  const vault = loadVault()
  delete vault[name]
  saveVault(vault)
}

// Best-effort redaction before content leaves the device.
export function redact(text: string): string {
  return text
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[email]')
    .replace(/(?:\+?\d[\d\s().-]{7,}\d)/g, '[phone]')
    .replace(/\b(?:\d[ -]*?){13,19}\b/g, '[card]')
    .replace(/\b(?:sk|pk|api|token|secret)[-_][A-Za-z0-9_-]{8,}\b/gi, '[key]')
}