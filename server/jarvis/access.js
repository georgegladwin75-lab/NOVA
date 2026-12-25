// Access control for NOVA: per-device keys, lockout after wrong guesses, real client address.
//
// Original NOVA code. The lockout and audit ideas follow the approach used in OpenJarvis (Apache 2.0)
// but no OpenJarvis code is copied here.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../paths.js';
import { auditLog } from './audit-log.js';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from '../nova-journal-store.js';

const DEVICE_FILE = () => path.join(DATA_DIR, 'devices.json');
const MAX_DEVICES = 10;
const FAIL_LIMIT = 8;                 // wrong keys allowed ...
const FAIL_WINDOW_MS = 10 * 60000;    // ... within 10 minutes
const LOCK_MS = 15 * 60000;           // then blocked for 15 minutes
const MAX_FAIL_ENTRIES = 10000;

let devices = null;
const sha = t => crypto.createHash('sha256').update(t).digest('hex');
const publicDevice = d => ({ id: d.id, name: d.name, created: d.created, lastSeen: d.lastSeen, revoked: d.revoked });

const MAX_DEVICE_STORE_BYTES = 512 * 1024;
function validDeviceStore(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Array.isArray(value.devices) && value.devices.length <= 1000 &&
    value.devices.every(device =>
      device && typeof device === 'object' && !Array.isArray(device) &&
      typeof device.id === 'string' && /^[a-f0-9-]{36}$/i.test(device.id) &&
      typeof device.name === 'string' && device.name.length <= 40 &&
      typeof device.hash === 'string' && /^[a-f0-9]{64}$/.test(device.hash) &&
      typeof device.created === 'string' && Number.isFinite(Date.parse(device.created)) &&
      (device.lastSeen === null || (typeof device.lastSeen === 'string' && Number.isFinite(Date.parse(device.lastSeen)))) &&
      typeof device.revoked === 'boolean'
    );
}

async function load() {
  if (devices) return;
  const parsed = await readNOVAJsonFile(DEVICE_FILE(), {
    maxBytes: MAX_DEVICE_STORE_BYTES,
    validate: validDeviceStore,
    emptyValue: () => ({ devices: [] })
  });
  devices = parsed.devices;
}
async function save() {
  await serializeNOVAFileWrite(DEVICE_FILE(), () =>
    writeNOVAJsonFile(DEVICE_FILE(), { devices }, MAX_DEVICE_STORE_BYTES)
  );
}

/** The caller's address. Only trusts proxy headers when NOVA_TRUST_PROXY=true (set it behind a tunnel or host proxy). */
export function clientIp(req) {
  if (process.env.NOVA_TRUST_PROXY === 'true') {
    const cf = req.get('cf-connecting-ip');
    if (cf) return cf.trim();
    const xf = req.get('x-forwarded-for');
    if (xf) return xf.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

// ---------- lockout ----------
const fails = new Map();   // address -> { n, first, until, logged }
setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of fails) if (f.until < now && now - f.first > FAIL_WINDOW_MS) fails.delete(ip);
}, 60000).unref();

export function lockoutSeconds(ip) {
  const f = fails.get(ip);
  return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0;
}
function recordFailure(ip, where) {
  const now = Date.now();
  let f = fails.get(ip);
  if (!f || now - f.first > FAIL_WINDOW_MS) f = { n: 0, first: now, until: 0, logged: 0 };
  f.n++;
  if (f.logged < 3) { f.logged++; auditLog('AUTH_FAILED', `wrong or missing key for ${where}`, { ip, attempts: f.n }); }
  if (f.n >= FAIL_LIMIT) {
    f.until = now + LOCK_MS; f.n = 0; f.first = now; f.logged = 0;
    auditLog('LOCKOUT', `address blocked for ${LOCK_MS / 60000} minutes after repeated wrong keys`, { ip });
  }
  // Bound attacker-controlled address cardinality so failed-auth traffic cannot
  // grow this process-local lockout map without limit.
  if (!fails.has(ip) && fails.size >= MAX_FAIL_ENTRIES) {
    const oldestIp = fails.keys().next().value;
    if (oldestIp !== undefined) fails.delete(oldestIp);
  }
  fails.set(ip, f);
}

// ---------- who is calling ----------
export async function authenticate(token) {
  if (!token || typeof token !== 'string') return null;
  const master = Buffer.from(process.env.NOVA_TOKEN || '');
  const given = Buffer.from(token);
  if (master.length && given.length === master.length && crypto.timingSafeEqual(given, master)) {
    return { kind: 'master', id: 'master', name: 'Master token' };
  }
  if (token.startsWith('nvd_')) {
    await load();
    const h = sha(token);
    const d = devices.find(x => x.hash === h && !x.revoked);
    if (d) {
      const last = d.lastSeen ? Date.parse(d.lastSeen) : 0;
      if (Date.now() - last > 10 * 60000) { d.lastSeen = new Date().toISOString(); save().catch(() => {}); }
      return { kind: 'device', id: d.id, name: d.name };
    }
  }
  return null;
}

/** Express middleware for /api. */
export async function accessMiddleware(req, res, next) {
  if (req.path === '/status') return next();

  const token = req.get('x-nova-token') || '';
  const isSecurityRoute =
    req.path === '/security' || req.path.startsWith('/security/');

  const remoteAddress = req.socket?.remoteAddress || '';
  const isLoopback = [
    '127.0.0.1',
    '::1',
    '::ffff:127.0.0.1'
  ].includes(remoteAddress);

  if (
    process.env.NOVA_LOCAL_NO_TOKEN === 'true' &&
    isLoopback &&
    !isSecurityRoute
  ) {
    const localUser = await authenticate(token);
    req.auth = localUser || {
      kind: 'local',
      id: 'local',
      name: 'Local session'
    };
    return next();
  }

  const ip = clientIp(req);
  const wait = lockoutSeconds(ip);
  if (wait) {
    res.setHeader('Retry-After', String(wait));
    return res.status(429).json({ error: 'Too many wrong keys from this address. Try again later.' });
  }

  const who = await authenticate(token);
  if (!who) {
    recordFailure(ip, req.path);
    return res.status(401).json({ error: 'Access token missing or wrong. Open NOVA Settings and enter your access token.' });
  }

  fails.delete(ip);
  req.auth = who;
  next();
}

export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
  if (req.get('x-forwarded-proto') === 'https') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  next();
}

// ---------- devices ----------
export async function pairDevice(name, by) {
  await load();
  if (devices.filter(d => !d.revoked).length >= MAX_DEVICES) throw Object.assign(new Error(`Limit of ${MAX_DEVICES} devices reached. Revoke one first.`), { status: 409 });
  const token = 'nvd_' + crypto.randomBytes(32).toString('base64url');
  const d = { id: crypto.randomUUID(), name: String(name || 'My device').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) || 'My device',
    hash: sha(token), created: new Date().toISOString(), lastSeen: null, revoked: false };
  devices.push(d);
  await save();
  await auditLog('DEVICE_PAIRED', `new device: ${d.name}`, { device: d.id, by: by?.name });
  return { token, device: publicDevice(d) };      // the key is shown once and never stored in readable form
}
export async function listDevices() { await load(); return devices.map(publicDevice); }
export async function revokeDevice(id, by) {
  await load();
  const d = devices.find(x => x.id === id);
  if (!d) throw Object.assign(new Error('Device not found'), { status: 404 });
  if (by.kind !== 'master' && by.id !== id) throw Object.assign(new Error('Only the master token can remove other devices.'), { status: 403 });
  d.revoked = true;
  await save();
  await auditLog('DEVICE_REVOKED', `device removed: ${d.name}`, { device: d.id, by: by.name });
  return publicDevice(d);
}
export function _resetForTests() { devices = null; fails.clear(); }
