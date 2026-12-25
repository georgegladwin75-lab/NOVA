import crypto from 'node:crypto';
import { isIP } from 'node:net';

const TERMINAL = new Set(['rejected', 'completed', 'failed', 'cancelled', 'expired']);
const ORIGIN_HOST = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/i;

function normalizeOrigin(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    throw Object.assign(new Error('A valid HTTPS target origin is required.'), { status: 400 });
  }
  let url;
  try { url = new URL(value); } catch {
    throw Object.assign(new Error('Target origin is not a valid URL.'), { status: 400 });
  }
  if (url.protocol !== 'https:' || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash ||
      !ORIGIN_HOST.test(url.hostname) || isIP(url.hostname) !== 0 || url.hostname.toLowerCase() === 'localhost') {
    throw Object.assign(new Error('Target must be a public HTTPS origin without credentials, path, query or fragment.'), { status: 400 });
  }
  return url.origin;
}

function publicJob(job) {
  return {
    id: job.id,
    targetOrigin: job.targetOrigin,
    purpose: job.purpose,
    scope: job.scope,
    status: job.status,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
    approvedAt: job.approvedAt,
    assignedPcDeviceId: job.assignedPcDeviceId,
    completedAt: job.completedAt,
    result: job.result ? { origin: job.result.origin, definition: job.result.definition } : null
  };
}

export function createNOVAPCDiscoveryJobStore({
  now = () => Date.now(),
  ttlMs = 10 * 60 * 1000,
  maxJobs = 100,
  initialJobs = []
} = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000) throw new TypeError('ttlMs must be at least 1000ms');
  if (!Number.isSafeInteger(maxJobs) || maxJobs < 1 || maxJobs > 1000) throw new TypeError('maxJobs must be between 1 and 1000');
  if (!Array.isArray(initialJobs) || initialJobs.length > maxJobs) throw new TypeError('initialJobs must be a bounded array');
  const jobs = new Map(initialJobs.map(job => [job.id, structuredClone(job)]));
  if (jobs.size !== initialJobs.length) throw new TypeError('initialJobs must not contain duplicate IDs');

  function expire() {
    const time = now();
    for (const [id, job] of jobs) {
      if (job.expiresAt <= time && !TERMINAL.has(job.status)) {
        job.status = 'expired';
        job.result = null;
      }
      if (TERMINAL.has(job.status) && job.expiresAt + ttlMs <= time) jobs.delete(id);
    }
  }

  function getOwned(jobId, actor) {
    expire();
    const job = jobs.get(jobId);
    if (!job) throw Object.assign(new Error('Discovery job not found or expired.'), { status: 404 });
    if (!actor || !['master', 'device', 'pc-local-user'].includes(actor.kind)) {
      throw Object.assign(new Error('Authenticated NOVA identity required.'), { status: 401 });
    }
    if (actor.kind === 'device' && actor.id !== job.requestedBy.id) {
      throw Object.assign(new Error('This device cannot access the discovery job.'), { status: 403 });
    }
    return job;
  }

  return Object.freeze({
    create({ actor, targetOrigin, purpose, scope = 'read-only' } = {}) {
      expire();
      if (!actor || !['master', 'device'].includes(actor.kind) || typeof actor.id !== 'string') {
        throw Object.assign(new Error('A paired NOVA device or master identity is required.'), { status: 401 });
      }
      if (jobs.size >= maxJobs) throw Object.assign(new Error('Discovery job capacity reached.'), { status: 429 });
      if (scope !== 'read-only') throw Object.assign(new Error('Initial discovery supports read-only scope only.'), { status: 400 });
      if (typeof purpose !== 'string' || !purpose.trim() || purpose.trim().length > 300) {
        throw Object.assign(new Error('Purpose must contain 1–300 characters.'), { status: 400 });
      }
      const created = now();
      const job = {
        id: crypto.randomUUID(),
        requestedBy: { kind: actor.kind, id: actor.id },
        targetOrigin: normalizeOrigin(targetOrigin),
        purpose: purpose.trim(),
        scope,
        status: 'pending_pc_approval',
        createdAt: new Date(created).toISOString(),
        expiresAt: created + ttlMs,
        approvedAt: null,
        assignedPcDeviceId: null,
        completedAt: null,
        result: null
      };
      jobs.set(job.id, job);
      return publicJob(job);
    },

    approve(jobId, actor) {
      const job = getOwned(jobId, actor);
      if (actor.kind !== 'pc-local-user' || typeof actor.id !== 'string' || !actor.id.trim()) throw Object.assign(new Error('Approval must be performed by an identified local PC Companion.'), { status: 403 });
      if (job.status !== 'pending_pc_approval') throw Object.assign(new Error('Only a pending job can be approved.'), { status: 409 });
      job.status = 'approved';
      job.assignedPcDeviceId = actor.id;
      job.approvedAt = new Date(now()).toISOString();
      return publicJob(job);
    },

    reject(jobId, actor) {
      const job = getOwned(jobId, actor);
      if (actor.kind !== 'pc-local-user') throw Object.assign(new Error('Rejection must be performed locally on the paired PC.'), { status: 403 });
      if (job.status !== 'pending_pc_approval') throw Object.assign(new Error('Only a pending job can be rejected.'), { status: 409 });
      job.status = 'rejected';
      return publicJob(job);
    },

    complete(jobId, actor, result) {
      const job = getOwned(jobId, actor);
      if (actor.kind !== 'pc-local-user' || actor.id !== job.assignedPcDeviceId) throw Object.assign(new Error('Only the PC that locally approved this discovery job can submit its result.'), { status: 403 });
      if (job.status !== 'approved') throw Object.assign(new Error('Discovery job must be approved before completion.'), { status: 409 });
      if (!result || result.origin !== job.targetOrigin || !result.definition ||
          typeof result.definition !== 'object' || Array.isArray(result.definition) ||
          JSON.stringify(result).length > 64 * 1024) {
        throw Object.assign(new Error('Result must be a bounded declarative definition for the approved origin.'), { status: 400 });
      }
      const forbidden = /^(authorization|cookie|set-cookie|password|token|secret|api[_-]?key|har|rawCapture|sourceCode)$/i;
      const keys = [];
      const walk = (value, depth = 0) => {
        if (depth > 8) throw Object.assign(new Error('Definition nesting is too deep.'), { status: 400 });
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
          if (forbidden.test(key)) throw Object.assign(new Error('Sensitive credentials, raw captures and executable source are not accepted.'), { status: 400 });
          keys.push(key);
          if (keys.length > 500) throw Object.assign(new Error('Definition contains too many fields.'), { status: 400 });
          walk(child, depth + 1);
        }
      };
      walk(result.definition);
      job.status = 'completed';
      job.completedAt = new Date(now()).toISOString();
      job.result = { origin: result.origin, definition: structuredClone(result.definition) };
      return publicJob(job);
    },

    cancel(jobId, actor) {
      const job = getOwned(jobId, actor);
      if (TERMINAL.has(job.status)) return publicJob(job);
      job.status = 'cancelled';
      job.result = null;
      return publicJob(job);
    },

    listApprovedForPC(deviceId, limit = 5) {
      expire();
      if (typeof deviceId !== 'string' || !deviceId.trim()) throw Object.assign(new Error('Verified PC device identity required.'), { status: 401 });
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw Object.assign(new Error('Invalid discovery job batch limit.'), { status: 400 });
      return [...jobs.values()].filter(job => job.status === 'approved' && job.assignedPcDeviceId === deviceId).slice(0, limit).map(publicJob);
    },
    snapshot() { expire(); return [...jobs.values()].map(job => structuredClone(job)); },
    get(jobId, actor) { return publicJob(getOwned(jobId, actor)); },
    list(actor) {
      expire();
      if (!actor || !['master', 'device', 'pc-local-user'].includes(actor.kind)) {
        throw Object.assign(new Error('Authenticated NOVA identity required.'), { status: 401 });
      }
      return [...jobs.values()]
        .filter(job => actor.kind !== 'device' || job.requestedBy.id === actor.id)
        .map(publicJob);
    }
  });
}
