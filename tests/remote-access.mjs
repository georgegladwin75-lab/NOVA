import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-remote-test-'));
process.env.STORAGE_DIR = storage;
process.env.NOVA_TOKEN = 'test-master-token';
process.env.NOVA_TRUST_PROXY = 'false';

const access = await import('../server/jarvis/access.js');

const mockRequest = (remoteAddress, secure = false, forwardedProto = '', headers = {}) => ({
  socket: { remoteAddress },
  secure,
  ip: remoteAddress,
  get: name => name === 'x-forwarded-proto' ? forwardedProto : headers[name]
});
assert.equal(access.isSecureRequest(mockRequest('127.0.0.1'), {}), true, 'loopback HTTP is allowed for local app traffic');
assert.equal(access.isSecureRequest(mockRequest('192.168.1.20'), {}), false, 'LAN HTTP is blocked');
assert.equal(access.isSecureRequest(mockRequest('203.0.113.20', true), {}), true, 'direct HTTPS is allowed');
assert.equal(access.isSecureRequest(mockRequest('127.0.0.1', false, 'https'), { NOVA_TRUST_PROXY: 'true' }), true, 'loopback HTTPS proxy is allowed');
assert.equal(access.isSecureRequest(mockRequest('10.0.0.2', false, 'https'), { NOVA_TRUST_PROXY: 'true', NOVA_TRUST_PROXY_IPS: '10.0.0.2' }), true, 'explicit trusted proxy IP is allowed');
assert.equal(access.isSecureRequest(mockRequest('203.0.113.20', false, 'https'), { NOVA_TRUST_PROXY: 'true' }), false, 'external spoofed forwarded headers are ignored');
assert.equal(access.isSecureRequest(mockRequest('203.0.113.20', false, 'https'), { NOVA_TRUST_PROXY: 'false' }), false, 'forwarded headers are ignored when proxy trust is off');
assert.equal(access.isSecureRequest(mockRequest('203.0.113.20', false, 'http'), { NOVA_TRUST_PROXY: 'true' }), false, 'forwarded HTTP is blocked');
assert.equal(access.isWindowsDeviceRouteAllowed('/windows/next'), true, 'Windows companion can poll tasks');
assert.equal(access.isWindowsDeviceRouteAllowed('/windows/result'), true, 'Windows companion can return task results');
assert.equal(access.isWindowsDeviceRouteAllowed('/chat'), false, 'Windows device token cannot access chat routes');
assert.equal(access.isWindowsDeviceRouteAllowed('/security/devices'), false, 'Windows device token cannot access security administration');

try {
  assert.equal(await access.authenticate(''), null);
  const master = await access.authenticate('test-master-token');
  assert.equal(master.kind, 'master');
  assert.equal(access.getAgentSource(master), 'external', 'master credentials alone must not activate app-only capabilities');

  const first = await access.pairDevice('Phone One', { name: 'Master' });
  const second = await access.pairDevice('Phone Two', { name: 'Master' });
  const windows = await access.pairDevice('Windows Companion', { name: 'Master' }, 'windows');
  assert.equal(windows.device.platform, 'windows');
  assert.equal((await access.authenticate(windows.token)).platform, 'windows');
  await assert.rejects(
    access.pairDevice('Unknown Device', { name: 'Master' }, 'unsupported'),
    error => error.status === 400,
    'unsupported device platforms must be rejected'
  );
  assert.match(first.token, /^nvd_[A-Za-z0-9_-]{43}$/);
  assert.equal((await access.authenticate(first.token)).id, first.device.id);
  const android = await access.pairDevice('Android Phone', { name: 'Master' }, 'android');
  assert.equal(access.getAgentSource(await access.authenticate(android.token)), 'app', 'paired Android identity may be treated as an app session');
  assert.equal(access.getAgentSource(await access.authenticate(windows.token)), 'external', 'Windows devices must not activate app-only capabilities');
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
  await access.revokeDevice(windows.device.id, { kind: 'master', id: 'master', name: 'Master' });
  assert.equal(await access.authenticate(windows.token), null, 'Windows device token can be revoked');

  const req = { ip: '198.51.100.10', socket: { remoteAddress: '203.0.113.20' }, get: name => name === 'cf-connecting-ip' ? '203.0.113.7' : undefined };
  assert.equal(access.clientIp(req), '198.51.100.10', 'forwarded IP is ignored unless explicitly trusted');
  process.env.NOVA_TRUST_PROXY = 'true';
  assert.equal(access.clientIp(req), '198.51.100.10', 'untrusted external clients cannot spoof proxy headers');
  process.env.NOVA_TRUST_PROXY_IPS = '203.0.113.20';
  assert.equal(access.clientIp(req), '203.0.113.7', 'explicitly trusted proxy IP may supply the client address');

  console.log('All remote access security tests passed.');
} finally {
  await fs.rm(storage, { recursive: true, force: true });
}
