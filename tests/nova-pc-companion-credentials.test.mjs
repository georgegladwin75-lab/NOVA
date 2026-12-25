import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-pc-credentials-'));
process.env.STORAGE_DIR = directory;
const { createNOVAPCCompanionCredentialRegistry } = await import('../server/nova-pc-companion-credentials.js?credential-test');
const tokenHash = value => crypto.createHash('sha256').update(value).digest('hex');
let counter = 0;
let time = 1_800_000_000_000;
const registry = createNOVAPCCompanionCredentialRegistry({
  now: () => time,
  randomToken: () => 'npc_' + String(++counter).padStart(40, 'a')
});
const localPC = { kind: 'pc-local-user', id: 'local-pc-user' };
const phone = { kind: 'device', id: 'phone_12345678' };

try {
  await assert.rejects(() => registry.issue({
    deviceId: 'pc_device_123456', deviceName: 'Office PC', actor: phone
  }), { status: 403 }, 'phone device cannot issue a PC credential');

  const created = await registry.issue({
    deviceId: 'pc_device_123456', deviceName: 'Office PC', actor: localPC
  });
  assert.match(created.token, /^npc_[A-Za-z0-9_-]{40,128}$/);
  assert.equal(created.credential.deviceName, 'Office PC');
  assert.equal(created.credential.revokedAt, null);
  assert.equal(await registry.lookupByHash(tokenHash(created.token)).then(x => x.deviceId), 'pc_device_123456');

  const raw = await fs.readFile(path.join(directory, 'data', 'nova-pc-companion-credentials.json'), 'utf8');
  assert.equal(raw.includes(created.token), false, 'raw credential must never be persisted');
  assert.equal(raw.includes(tokenHash(created.token)), true, 'only credential hash is persisted');

  await assert.rejects(() => registry.issue({
    deviceId: 'pc_device_123456', deviceName: 'Office PC', actor: localPC
  }), { status: 409 }, 'one active credential per PC');
  await assert.rejects(() => registry.list(phone), { status: 403 });
  assert.equal((await registry.list(localPC)).length, 1);

  await assert.rejects(() => registry.revoke(created.credential.id, phone), { status: 403 });
  const revoked = await registry.revoke(created.credential.id, localPC);
  assert.ok(revoked.revokedAt);
  assert.equal((await registry.lookupByHash(tokenHash(created.token))).revoked, true);
  await assert.rejects(() => registry.revoke('00000000-0000-4000-8000-000000000000', localPC), { status: 404 });

  const reissued = await registry.issue({
    deviceId: 'pc_device_123456', deviceName: 'Office PC', actor: localPC
  });
  assert.notEqual(reissued.token, created.token);
  assert.equal((await registry.list(localPC)).length, 2);
  time += 1000;
  console.log('NOVA PC Companion durable credential tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
