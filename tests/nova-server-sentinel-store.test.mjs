import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-sentinel-store-'));
process.env.STORAGE_DIR = root;
const sentinel = await import('../server/sentinel.js?test=corrupt-store-protection');
const store = path.join(root, 'data', 'sentinel-errors.json');

try {
  const recorded = await sentinel.recordSentinelError({
    source: 'test',
    operation: 'initial-write',
    error: new Error('safe test failure')
  });
  assert.ok(recorded, 'valid history should be recorded');
  const before = await fs.readFile(store, 'utf8');
  assert.equal(JSON.parse(before).length, 1);

  const corrupt = '{ this is intentionally corrupt';
  await fs.writeFile(store, corrupt, 'utf8');
  const rejected = await sentinel.recordSentinelError({
    source: 'test',
    operation: 'must-not-overwrite',
    error: new Error('second failure')
  });
  assert.equal(rejected, null, 'corrupt history should block new writes');
  assert.equal(await fs.readFile(store, 'utf8'), corrupt, 'corrupt file must remain untouched');
  await assert.rejects(() => sentinel.getSentinelHistory(), /Unexpected|JSON/i);
  console.log('NOVA server SENTINEL store tests passed');
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
