import crypto from 'node:crypto'

const TTL_MS = 15 * 60 * 1000

function signingKey() {
  const token = process.env.NOVA_TOKEN || ''
  if (token.length < 16) throw new Error('NOVA_TOKEN is not configured')
  return crypto.createHash('sha256')
    .update('NOVA_FILE_LINKS_V1:')
    .update(token)
    .digest()
}

function signature(id, name, expires) {
  return crypto.createHmac('sha256', signingKey())
    .update(`${id}\n${name}\n${expires}`)
    .digest('hex')
}

export function createSignedFileUrl(id, name) {
  const expires = Math.floor((Date.now() + TTL_MS) / 1000)
  const sig = signature(id, name, expires)

  return `/files/${id}/${encodeURIComponent(name)}?expires=${expires}&sig=${sig}`
}

export function verifyFileSignature(id, name, expires, sig) {
  if (!/^\d+$/.test(String(expires))) return false
  if (typeof sig !== 'string' || !/^[a-f0-9]{64}$/i.test(sig)) return false

  const expiry = Number(expires)
  const now = Math.floor(Date.now() / 1000)

  if (!Number.isSafeInteger(expiry) || expiry < now || expiry > now + 16 * 60)
    return false

  const expected = Buffer.from(signature(id, name, expiry), 'hex')
  const supplied = Buffer.from(sig, 'hex')

  return crypto.timingSafeEqual(expected, supplied)
}
