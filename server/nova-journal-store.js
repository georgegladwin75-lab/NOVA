import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// Shared by all journal modules in this Node process, including duplicate module imports.
const queues = new Map();

export function serializeNOVAFileWrite(filePath, operation) {
  const key = path.resolve(filePath);
  const previous = queues.get(key) || Promise.resolve();
  const next = previous.catch(() => {}).then(operation);
  queues.set(key, next);
  return next.finally(() => { if (queues.get(key) === next) queues.delete(key); });
}

export async function readNOVAJsonFile(filePath, { maxBytes, validate, emptyValue }) {
  let handle;
  try {
    handle = await fs.open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error('journal_size_or_type_invalid');
    const raw = await handle.readFile('utf8');
    if (Buffer.byteLength(raw, 'utf8') > maxBytes) throw new Error('journal_size_limit_exceeded');
    const parsed = JSON.parse(raw);
    if (!validate(parsed)) throw new Error('journal_schema_invalid');
    return parsed;
  } catch (error) {
    if (error.code === 'ENOENT') return emptyValue();
    throw error;
  } finally {
    await handle?.close().catch(() => {});
  }
}

export async function writeNOVAJsonFile(filePath, value, maxBytes) {
  const payload = JSON.stringify(value);
  if (Buffer.byteLength(payload, 'utf8') > maxBytes) throw new Error('journal_size_limit_exceeded');
  const directory = path.dirname(filePath);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  const temp = filePath + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
  let handle;
  try {
    handle = await fs.open(temp, 'wx', 0o600);
    await handle.writeFile(payload, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;
    await fs.rename(temp, filePath);
    await fs.chmod(filePath, 0o600);
    // Best-effort directory sync makes the rename more durable on supported filesystems.
    let directoryHandle;
    try { directoryHandle = await fs.open(directory, constants.O_RDONLY); await directoryHandle.sync(); }
    catch {}
    finally { await directoryHandle?.close().catch(() => {}); }
  } catch (error) {
    await handle?.close().catch(() => {});
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
}