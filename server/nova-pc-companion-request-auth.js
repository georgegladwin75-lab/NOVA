import crypto from 'node:crypto';

const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => crypto.createHmac('sha256', key).update(value).digest('hex');
const safeEqualHex = (left, right) => {
  if (typeof left !== 'string' || typeof right !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return crypto.timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
};

/**
 * Verifies signed PC Companion requests. The caller must supply a credential
 * lookup backed by the durable, revocable PC credential registry.
 *
 * Canonical message:
 *   NOVA-PC-V1\nMETHOD\nPATH\nTIMESTAMP\nNONCE\nSHA256(BODY)
 *
 * The client derives the HMAC key as SHA256(raw credential). The server stores
 * only that derived hash, so it can verify signatures without storing the
 * bearer credential in readable form.
 */
export function createNOVAPCCompanionRequestVerifier({
  lookupCredential,
  now = () => Date.now(),
  maxClockSkewMs = 60_000,
  nonceTtlMs = 2 * 60_000,
  maxNonces = 10_000,
  maxBodyBytes = 256 * 1024
} = {}) {
  if (typeof lookupCredential !== 'function' ||
      !Number.isSafeInteger(maxClockSkewMs) || maxClockSkewMs < 1000 ||
      !Number.isSafeInteger(nonceTtlMs) || nonceTtlMs < maxClockSkewMs ||
      !Number.isSafeInteger(maxNonces) || maxNonces < 100 ||
      !Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1 || maxBodyBytes > 1024 * 1024) {
    throw new TypeError('Invalid PC Companion request verifier configuration');
  }

  const seenNonces = new Map();

  function cleanup(time) {
    for (const [key, expiresAt] of seenNonces) {
      if (expiresAt <= time) seenNonces.delete(key);
    }
    while (seenNonces.size >= maxNonces) {
      const oldest = seenNonces.keys().next().value;
      if (oldest === undefined) break;
      seenNonces.delete(oldest);
    }
  }

  return Object.freeze({
    async verify({ token, timestamp, nonce, method, path, body = '', signature } = {}) {
      const time = now();
      cleanup(time);
      if (typeof token !== 'string' || token.length < 32 || token.length > 256) {
        return { ok: false, status: 401, reason: 'invalid_credential' };
      }
      if (!Number.isSafeInteger(timestamp) || Math.abs(time - timestamp) > maxClockSkewMs) {
        return { ok: false, status: 401, reason: 'timestamp_out_of_window' };
      }
      if (typeof nonce !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(nonce) ||
          typeof method !== 'string' || !/^[A-Z]{3,10}$/.test(method) ||
          typeof path !== 'string' || !path.startsWith('/api/pc/') ||
          path.includes('\\n') || path.includes('\\r') ||
          typeof body !== 'string' || Buffer.byteLength(body, 'utf8') > maxBodyBytes) {
        return { ok: false, status: 400, reason: 'invalid_request_shape' };
      }

      const credentialHash = sha256(token);
      const credential = await lookupCredential(credentialHash);
      if (!credential || credential.revoked === true ||
          typeof credential.deviceId !== 'string' || !credential.deviceId) {
        return { ok: false, status: 401, reason: 'credential_revoked_or_unknown' };
      }

      const nonceKey = credentialHash + ':' + nonce;
      if (seenNonces.has(nonceKey)) {
        return { ok: false, status: 409, reason: 'replayed_nonce' };
      }

      const bodyHash = sha256(body);
      const canonical = ['NOVA-PC-V1', method, path, String(timestamp), nonce, bodyHash].join('\\n');
      const expected = hmac(Buffer.from(credentialHash, 'hex'), canonical);
      if (!safeEqualHex(signature, expected)) {
        return { ok: false, status: 401, reason: 'invalid_signature' };
      }

      seenNonces.set(nonceKey, time + nonceTtlMs);
      return { ok: true, deviceId: credential.deviceId, credentialId: credential.id };
    },

    pendingNonceCount() { cleanup(now()); return seenNonces.size; }
  });
}

export function signNOVAPCCompanionRequest({ token, timestamp, nonce, method, path, body = '' } = {}) {
  if (typeof token !== 'string' || token.length < 32 ||
      !Number.isSafeInteger(timestamp) || typeof nonce !== 'string' ||
      typeof method !== 'string' || typeof path !== 'string' || typeof body !== 'string') {
    throw new TypeError('Invalid PC Companion signing input');
  }
  const credentialHash = sha256(token);
  const canonical = [
    'NOVA-PC-V1', method, path, String(timestamp), nonce, sha256(body)
  ].join('\\n');
  return hmac(Buffer.from(credentialHash, 'hex'), canonical);
}
