import crypto from 'node:crypto';

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const constantEqual = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

function makeCode(bytes = crypto.randomBytes(6)) {
  let code = '';
  for (const byte of bytes) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return code;
}

export function createNOVAPCCompanionPairingStore({
  now = () => Date.now(),
  requestTtlMs = 5 * 60 * 1000,
  grantTtlMs = 60 * 1000,
  maxPending = 50,
  maxCodeAttempts = 5,
  randomCode = makeCode,
  randomToken = () => crypto.randomBytes(32).toString('base64url')
} = {}) {
  if (!Number.isSafeInteger(requestTtlMs) || requestTtlMs < 1000 ||
      !Number.isSafeInteger(grantTtlMs) || grantTtlMs < 1000 ||
      !Number.isSafeInteger(maxPending) || maxPending < 1 || maxPending > 500 ||
      !Number.isSafeInteger(maxCodeAttempts) || maxCodeAttempts < 1 || maxCodeAttempts > 10) {
    throw new TypeError('Invalid PC pairing store limits');
  }

  const requests = new Map();
  const grants = new Map();

  function cleanup() {
    const time = now();
    for (const [id, item] of requests) if (item.expiresAt <= time) requests.delete(id);
    for (const [hash, item] of grants) if (item.expiresAt <= time) grants.delete(hash);
  }

  return Object.freeze({
    createRequest({ deviceId, deviceName } = {}) {
      cleanup();
      if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9_-]{8,128}$/.test(deviceId)) {
        throw Object.assign(new Error('A valid paired-device ID is required.'), { status: 400 });
      }
      if (typeof deviceName !== 'string' || !deviceName.trim() || deviceName.trim().length > 40) {
        throw Object.assign(new Error('Device name must contain 1–40 characters.'), { status: 400 });
      }
      if (requests.size >= maxPending) {
        throw Object.assign(new Error('PC pairing request capacity reached.'), { status: 429 });
      }
      const id = crypto.randomUUID();
      const code = randomCode();
      if (typeof code !== 'string' || !/^[A-Z2-9]{6}$/.test(code)) {
        throw new TypeError('Pairing code generator returned an invalid code');
      }
      const createdAt = now();
      requests.set(id, {
        id, deviceId, deviceName: deviceName.trim(),
        codeHash: crypto.createHash('sha256').update(code).digest('hex'),
        createdAt, expiresAt: createdAt + requestTtlMs, failedAttempts: 0
      });
      return { requestId: id, userCode: code, expiresAt: createdAt + requestTtlMs };
    },

    approveRequest(requestId, userCode, actor) {
      cleanup();
      if (actor?.kind !== 'pc-local-user') {
        throw Object.assign(new Error('Pairing approval must happen in the local PC Companion UI.'), { status: 403 });
      }
      const request = requests.get(requestId);
      if (!request) throw Object.assign(new Error('Pairing request not found or expired.'), { status: 404 });
      const suppliedHash = crypto.createHash('sha256').update(String(userCode || '')).digest('hex');
      if (!constantEqual(suppliedHash, request.codeHash)) {
        request.failedAttempts += 1;
        if (request.failedAttempts >= maxCodeAttempts) requests.delete(requestId);
        throw Object.assign(new Error('Pairing code is incorrect.'), { status: 403 });
      }
      requests.delete(requestId);
      const grant = randomToken();
      if (typeof grant !== 'string' || grant.length < 32 || grant.length > 256) {
        throw new TypeError('Pairing grant generator returned an invalid token');
      }
      const hash = crypto.createHash('sha256').update(grant).digest('hex');
      const expiresAt = now() + grantTtlMs;
      grants.set(hash, { deviceId: request.deviceId, deviceName: request.deviceName, expiresAt });
      return { grant, deviceId: request.deviceId, deviceName: request.deviceName, expiresAt };
    },

    consumeGrant(grant, deviceId, actor) {
      cleanup();
      if (actor?.kind !== 'pc-companion') {
        throw Object.assign(new Error('Only the local PC Companion can consume a pairing grant.'), { status: 403 });
      }
      if (typeof grant !== 'string' || grant.length < 32 || grant.length > 256) {
        throw Object.assign(new Error('Invalid pairing grant.'), { status: 401 });
      }
      const hash = crypto.createHash('sha256').update(grant).digest('hex');
      const item = grants.get(hash);
      if (!item || item.deviceId !== deviceId) {
        throw Object.assign(new Error('Pairing grant is invalid, expired, or bound to another device.'), { status: 401 });
      }
      grants.delete(hash);
      return { deviceId: item.deviceId, deviceName: item.deviceName, pairedAt: new Date(now()).toISOString() };
    },

    revokePendingRequest(requestId, actor) {
      if (actor?.kind !== 'pc-local-user') {
        throw Object.assign(new Error('Pairing requests can only be dismissed locally on the PC.'), { status: 403 });
      }
      return requests.delete(requestId);
    },

    pendingCount() { cleanup(); return requests.size; }
  });
}
