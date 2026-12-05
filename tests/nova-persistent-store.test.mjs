import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-persistent-store-'));
process.env.STORAGE_DIR = directory;
const store = await import('../server/persistent-store.js?first=1');
const duplicate = await import('../server/persistent-store.js?second=1');
const dataDir = path.join(directory, 'data');
const target = path.join(dataDir, 'state.json');

try {
  assert.deepEqual(await store.readPersistentJson('missing.json', { safe: true }), { safe: true });
  await Promise.all(Array.from({ length: 25 }, (_, index) =>
    (index % 2 ? store : duplicate).writePersistentJson('state.json', { sequence: index })
  ));
  assert.deepEqual(await store.readPersistentJson('state.json'), { sequence: 24 });

  await assert.rejects(() => store.writePersistentJson('../escape.json', {}), /Invalid storage filename/);
  await assert.rejects(() => store.writePersistentJson('oversized.json', { payload: 'x'.repeat(4 * 1024 * 1024) }), /journal_size_limit_exceeded/);

  await fs.rename(target, target + '.real');
  await fs.symlink(target + '.real', target);
  await assert.rejects(() => store.readPersistentJson('state.json'), error =>
    error.code === 'ELOOP' || error.code === 'ERR_FS_EISDIR'
  );
  console.log('NOVA persistent-store tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
