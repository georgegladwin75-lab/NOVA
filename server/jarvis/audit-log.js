// Tamper-evident audit log for NOVA.
//
// Based on the audit design in OpenJarvis (https://github.com/open-jarvis/OpenJarvis), Apache License 2.0.
// Original: src/openjarvis/security/audit.py (hash-chained events).
// Changes: rewritten in JavaScript; stored as an append-only JSON-lines file instead of SQLite (no extra
// dependency); secrets are redacted before anything is written; the file rotates when it gets large.
//
// Every entry contains the hash of the entry before it. If anyone edits, deletes or reorders a line,
// verifyAudit() reports exactly where the chain breaks. Note: this proves the file was not changed by
// accident or by an attacker who does not know the format; it cannot stop someone with full control of the
// server from rewriting the whole file.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from '../paths.js';
import { redactSecrets } from './secret-scanner.js';

const GENESIS = 'GENESIS';
const MAX_BYTES = 5 * 1024 * 1024;
const file = () => path.join(DATA_DIR, 'audit.jsonl');

let tail = null;                 // hash of the last entry
let queue = Promise.resolve();   // serialises writes so the chain stays in order

const clean = (value, max) => redactSecrets(String(value ?? '')).text.slice(0, max);

function cleanData(data) {
  const out = {};
  for (const key of Object.keys(data || {}).sort().slice(0, 10)) {
    const v = data[key];
    out[key.slice(0, 40)] = typeof v === 'number' || typeof v === 'boolean' ? v : clean(typeof v === 'object' ? JSON.stringify(v) : v, 200);
  }
  return out;
}

const hashOf = e => crypto.createHash('sha256')
  .update([e.prev, e.id, e.ts, e.type, e.summary, JSON.stringify(e.data)].join('|')).digest('hex');

async function loadTail() {
  if (tail !== null) return;
  try {
    const lines = (await fs.readFile(file(), 'utf8')).trimEnd().split('\n').filter(Boolean);
    tail = lines.length ? JSON.parse(lines[lines.length - 1]).hash : GENESIS;
  } catch { tail = GENESIS; }
}

async function rotateIfNeeded() {
  try {
    const st = await fs.stat(file());
    if (st.size > MAX_BYTES) await fs.rename(file(), path.join(DATA_DIR, `audit-${Date.now()}.jsonl`));
  } catch { /* no file yet */ }
}

/** Record an event. Never throws. */
export function auditLog(type, summary = '', data = {}) {
  queue = queue.then(async () => {
    try {
      await fs.mkdir(DATA_DIR, { recursive: true });
      await loadTail();
      await rotateIfNeeded();
      const e = { id: crypto.randomUUID(), ts: new Date().toISOString(), type: String(type).slice(0, 40),
        summary: clean(summary, 300), data: cleanData(data), prev: tail };
      e.hash = hashOf(e);
      await fs.appendFile(file(), JSON.stringify(e) + '\n', { mode: 0o600 });
      tail = e.hash;
    } catch (err) { console.error('[NOVA audit] could not write:', err.message); }
  });
  return queue;
}

/** Most recent entries, newest first. */
export async function readAudit({ limit = 50, type = '' } = {}) {
  await queue;
  try {
    const lines = (await fs.readFile(file(), 'utf8')).trimEnd().split('\n').filter(Boolean);
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < Math.min(200, limit); i--) {
      try { const e = JSON.parse(lines[i]); if (!type || e.type === type) out.push(e); } catch { /* skip bad line */ }
    }
    return out;
  } catch { return []; }
}

/** Check the whole current file. Returns { ok, count, brokenAt?, reason? }. */
export async function verifyAudit() {
  await queue;
  let lines;
  try { lines = (await fs.readFile(file(), 'utf8')).trimEnd().split('\n').filter(Boolean); }
  catch { return { ok: true, count: 0 }; }
  let prev = null;
  for (let i = 0; i < lines.length; i++) {
    let e;
    try { e = JSON.parse(lines[i]); } catch { return { ok: false, count: i, brokenAt: i + 1, reason: 'unreadable line' }; }
    if (prev !== null && e.prev !== prev) return { ok: false, count: i, brokenAt: i + 1, reason: 'chain link does not match (entry removed, reordered or edited)' };
    if (hashOf(e) !== e.hash) return { ok: false, count: i, brokenAt: i + 1, reason: 'entry content was changed' };
    prev = e.hash;
  }
  return { ok: true, count: lines.length };
}
