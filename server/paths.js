import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Where generated files and saved data live. On a host with a persistent disk, set STORAGE_DIR to that disk's path.
const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const STORAGE = process.env.STORAGE_DIR || ROOT;
export const FILES_DIR = path.join(STORAGE, 'files');
export const DATA_DIR = path.join(STORAGE, 'data');
