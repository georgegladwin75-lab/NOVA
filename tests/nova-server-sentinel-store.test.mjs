import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-sentinel-store-'));
process.env.STORAGE_DIR = root;
const store = path.join(root, 'data', 'sentinel-errors.json');

try {
  await fs.mkdir(path.dirname(store), { recursive: true });
  const corrupt = '{ this is intentionally corrupt';
  await fs.writeFile(store, corrupt, 'utf8');

  const sentinel = await import('../server/sentinel.js?test=corrupt-store-protection');
  const rejected = await sentinel.recordSentinelError({
    source: 'test',
    operation: 'must-not-overwrite',
    error: new Error('first failure')
  });
  assert.equal(rejected, null, 'corrupt history should block new writes');
  assert.equal(await fs.readFile(store, 'utf8'), corrupt, 'corrupt file must remain untouched');
  await assert.rejects(() => sentinel.getSentinelHistory(), /Unexpected|JSON/i);

  await fs.rm(store, { force: true });
  const recorded = await sentinel.recordSentinelError({
    source: 'test',
    operation: 'initial-write',
    error: new Error('safe test failure')
  });
  assert.ok(recorded, 'a missing store should initialise normally');
  assert.equal(JSON.parse(await fs.readFile(store, 'utf8')).length, 1);
  console.log('NOVA server SENTINEL store tests passed');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
