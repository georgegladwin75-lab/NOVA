import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-remote-test-'));
process.env.STORAGE_DIR = storage;
process.env.NOVA_TOKEN = 'test-master-token';
process.env.NOVA_TRUST_PROXY = 'false';

const access = await import('../server/jarvis/access.js');

try {
  assert.equal(await access.authenticate(''), null);
  assert.equal((await access.authenticate('test-master-token')).kind, 'master');

  const first = await access.pairDevice('Phone One', { name: 'Master' });
  const second = await access.pairDevice('Phone Two', { name: 'Master' });
  assert.match(first.token, /^nvd_[A-Za-z0-9_-]{43}$/);
  assert.equal((await access.authenticate(first.token)).id, first.device.id);
  assert.equal((await access.authenticate(second.token)).id, second.device.id);

  const stored = await fs.readFile(path.join(storage, 'data', 'devices.json'), 'utf8');
  assert.equal(stored.includes(first.token), false, 'device token must never be stored in plaintext');
  assert.equal(stored.includes(second.token), false, 'device token must never be stored in plaintext');

  await assert.rejects(
    access.revokeDevice(second.device.id, { kind: 'device', id: first.device.id, name: 'Phone One' }),
    error => error.status === 403,
    'one paired device cannot revoke another device'
  );

  await access.revokeDevice(first.device.id, { kind: 'device', id: first.device.id, name: 'Phone One' });
  assert.equal(await access.authenticate(first.token), null, 'revoked device token must stop authenticating');

  await access.revokeDevice(second.device.id, { kind: 'master', id: 'master', name: 'Master' });
  assert.equal(await access.authenticate(second.token), null, 'master can revoke a paired device');

  const req = { ip: '198.51.100.10', get: name => name === 'cf-connecting-ip' ? '203.0.113.7' : undefined };
  assert.equal(access.clientIp(req), '198.51.100.10', 'forwarded IP is ignored unless explicitly trusted');
  process.env.NOVA_TRUST_PROXY = 'true';
  assert.equal(access.clientIp(req), '203.0.113.7', 'trusted proxy IP is used when explicitly enabled');

  console.log('All remote access security tests passed.');
} finally {
  await fs.rm(storage, { recursive: true, force: true });
}
