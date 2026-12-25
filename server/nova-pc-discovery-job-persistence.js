import path from 'node:path';
import crypto from 'node:crypto';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';
import { DATA_DIR } from './paths.js';
import { createNOVAPCDiscoveryJobStore } from './nova-pc-discovery-jobs.js';

const STORE_PATH = path.resolve(process.env.NOVA_PC_DISCOVERY_JOB_STORE_PATH || path.join(DATA_DIR, 'nova-pc-discovery-jobs.json'));
const MAX_BYTES = 512 * 1024;
const MAX_JOBS = 100;

function validJob(job) {
  return job && typeof job === 'object' && !Array.isArray(job) &&
    Object.keys(job).length === 13 &&
    typeof job.id === 'string' && /^[0-9a-f-]{36}$/i.test(job.id) &&
    job.requestedBy && ['master', 'device'].includes(job.requestedBy.kind) &&
    typeof job.requestedBy.id === 'string' && job.requestedBy.id.length >= 1 && job.requestedBy.id.length <= 128 &&
    typeof job.targetOrigin === 'string' && /^https:\/\//.test(job.targetOrigin) &&
    typeof job.purpose === 'string' && job.purpose.length >= 1 && job.purpose.length <= 300 &&
    job.scope === 'read-only' &&
    ['pending_pc_approval', 'approved', 'rejected', 'completed', 'failed', 'cancelled', 'expired'].includes(job.status) &&
    typeof job.createdAt === 'string' && Number.isFinite(Date.parse(job.createdAt)) &&
    Number.isFinite(job.expiresAt) &&
    (job.approvedAt === null || (typeof job.approvedAt === 'string' && Number.isFinite(Date.parse(job.approvedAt)))) &&
    (job.assignedPcDeviceId === null || (typeof job.assignedPcDeviceId === 'string' && job.assignedPcDeviceId.length <= 128)) &&
    (job.completedAt === null || (typeof job.completedAt === 'string' && Number.isFinite(Date.parse(job.completedAt)))) &&
    (job.result === null || (job.result && typeof job.result === 'object' && !Array.isArray(job.result) &&
      job.result.origin === job.targetOrigin && job.result.definition && typeof job.result.definition === 'object' && !Array.isArray(job.result.definition)));
}

function validJournal(value) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === 2 && value.version === 1 &&
    Array.isArray(value.jobs) && value.jobs.length <= MAX_JOBS &&
    value.jobs.every(validJob) &&
    new Set(value.jobs.map(job => job.id)).size === value.jobs.length;
}

/**
 * Durable wrapper around the discovery state machine. Every mutation is
 * serialized and committed atomically before its result is returned.
 * Active jobs survive process restarts; expired jobs are cleaned on access.
 */
export async function createNOVAPersistentPCDiscoveryJobStore({
  now = () => Date.now(),
  ttlMs = 10 * 60 * 1000,
  maxJobs = MAX_JOBS,
  storePath = STORE_PATH
} = {}) {
  const journal = await readNOVAJsonFile(storePath, {
    maxBytes: MAX_BYTES,
    validate: validJournal,
    emptyValue: () => ({ version: 1, jobs: [] })
  });
  const store = createNOVAPCDiscoveryJobStore({ now, ttlMs, maxJobs, initialJobs: journal.jobs });
  const mutate = method => (...args) => serializeNOVAFileWrite(storePath, async () => {
    const result = store[method](...args);
    const snapshot = store.snapshot();
    await writeNOVAJsonFile(storePath, { version: 1, jobs: snapshot }, MAX_BYTES);
    return result;
  });

  return Object.freeze({
    create: mutate('create'),
    approve: mutate('approve'),
    reject: mutate('reject'),
    complete: mutate('complete'),
    cancel: mutate('cancel'),
    listApprovedForPC: (...args) => store.listApprovedForPC(...args),
    get: (...args) => store.get(...args),
    list: (...args) => store.list(...args),
    snapshot: () => store.snapshot()
  });
}
