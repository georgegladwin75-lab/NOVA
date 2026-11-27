import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';

const writes = new Map();

function storePath(name) {
  if (!/^[a-z0-9-]+\.json$/i.test(name)) {
    throw new Error('Invalid storage filename');
  }
  return path.join(DATA_DIR, name);
}

export async function readPersistentJson(name, fallback = {}) {
  await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });

  try {
    const raw = await fs.readFile(storePath(name), 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

export function writePersistentJson(name, value) {
  const previous = writes.get(name) || Promise.resolve();

  const next = previous.catch(() => {}).then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true, mode: 0o700 });

    const target = storePath(name);
    const temp = `${target}.${crypto.randomUUID()}.tmp`;

    try {
      await fs.writeFile(temp, JSON.stringify(value), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx'
      });
      await fs.rename(temp, target);
      await fs.chmod(target, 0o600);
    } catch (error) {
      await fs.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  });

  writes.set(name, next);
  return next.finally(() => {
    if (writes.get(name) === next) writes.delete(name);
  });
}
