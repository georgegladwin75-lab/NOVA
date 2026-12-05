import path from 'node:path';
import { constants } from 'node:fs';
import { DATA_DIR } from './paths.js';
import {
  readNOVAJsonFile,
  writeNOVAJsonFile,
  serializeNOVAFileWrite
} from './nova-journal-store.js';

const MAX_STORE_BYTES = 4 * 1024 * 1024;

function storePath(name) {
  if (typeof name !== 'string' || !/^[a-z0-9-]+\\.json$/i.test(name)) {
    throw new Error('Invalid storage filename');
  }
  return path.resolve(DATA_DIR, name);
}

export async function readPersistentJson(name, fallback = {}) {
  const target = storePath(name);
  return readNOVAJsonFile(target, {
    maxBytes: MAX_STORE_BYTES,
    validate: value => value !== undefined,
    emptyValue: () => fallback
  });
}

export function writePersistentJson(name, value) {
  const target = storePath(name);
  return serializeNOVAFileWrite(target, () =>
    writeNOVAJsonFile(target, value, MAX_STORE_BYTES)
  );
}
