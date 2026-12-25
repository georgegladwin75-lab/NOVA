import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';

const STORE = path.join(DATA_DIR, 'sentinel-errors.json');
const MAX_ERRORS = 500;
const MAX_STORE_BYTES = 2 * 1024 * 1024;
let writeQueue = Promise.resolve();
let history = [];
let loaded = false;

function clean(value, max = 500) {
  return String(value ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*["']?[^"',\s}]+/gi, '$1=[REDACTED]')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
    .replace(/AIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]')
    .replace(/data:image\/[^;]+;base64,[A-Za-z0-9+/=]+/gi, '[IMAGE REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, max);
}

function classify(message, status, source) {
  const m = message.toLowerCase();

  if (status === 429 || /rate.?limit|too many requests|quota exceeded|tpm limit/.test(m))
    return 'provider_rate_limit';

  if (status === 401 || status === 403 || /unauthorized|forbidden|invalid api key|authentication/.test(m))
    return 'provider_authentication';

  if (/timeout|timed out|aborted/.test(m))
    return 'network_timeout';

  if (/econnrefused|enotfound|fetch failed|network|socket hang up/.test(m))
    return 'network_unavailable';

  if (/not configured|missing.*key|environment variable/.test(m))
    return 'configuration_missing';

  if (/invalid|malformed|unsupported|must be|required/.test(m))
    return 'invalid_input';

  if (/permission denied|eacces|readonly/.test(m))
    return 'permission_error';

  if (status >= 500 || /temporarily unavailable|overloaded|server error/.test(m))
    return 'service_unavailable';

  if (source === 'tool' || source === 'agent')
    return 'tool_or_agent_error';

  if (source === 'frontend')
    return 'frontend_error';

  if (source === 'sentinel')
    return 'sentinel_error';

  return 'unknown';
}

function diagnose(category, message, status, source) {
  const result = {
    category,
    likelyCause: 'The available error information is not sufficient to identify the exact cause.',
    recommendation: 'Inspect the related operation and its recent error history.',
    recoverable: false
  };

  const advice = {
    provider_rate_limit: [
      'The AI provider quota or rate limit was reached.',
      'Wait for quota recovery, reduce request size, or use another available provider.'
    ],
    provider_authentication: [
      'The provider rejected authentication or permissions.',
      'Check the provider key and account permissions without exposing the key.'
    ],
    network_timeout: [
      'The operation exceeded its time limit.',
      'Retry with bounded backoff and check network stability.'
    ],
    network_unavailable: [
      'The service could not be reached.',
      'Check connectivity, DNS and service availability before retrying.'
    ],
    configuration_missing: [
      'A required configuration value may be missing.',
      'Check the required environment variable name and configure it securely.'
    ],
    invalid_input: [
      'The operation received data in an unsupported or invalid format.',
      'Validate the input and correct the responsible caller or schema.'
    ],
    permission_error: [
      'The operation was blocked by a file or system permission.',
      'Inspect the specific path and grant only the minimum required permission.'
    ],
    service_unavailable: [
      'The external service or backend returned a server-side failure.',
      'Retry later or use an available alternative service.'
    ],
    tool_or_agent_error: [
      'An agent tool or task operation failed.',
      'Inspect the tool implementation and its input validation.'
    ]
  };

  if (advice[category]) {
    result.likelyCause = advice[category][0];
    result.recommendation = advice[category][1];
  }

  result.recoverable = [
    'provider_rate_limit',
    'network_timeout',
    'network_unavailable',
    'service_unavailable'
  ].includes(category);

  if (status === 400 && /thought_signature/.test(message.toLowerCase())) {
    result.likelyCause = 'The Gemini tool-call continuation is missing provider-specific thought-signature metadata.';
    result.recommendation = 'Preserve the original assistant tool-call metadata when constructing the next conversation turn.';
  }

  return result;
}

function validHistory(value) {
  if (!Array.isArray(value) || value.length > MAX_ERRORS) return false;
  return value.every(item =>
    item && typeof item === 'object' && !Array.isArray(item) &&
    typeof item.id === 'string' && /^[a-f0-9-]{36}$/.test(item.id) &&
    typeof item.fingerprint === 'string' && /^[a-f0-9]{24}$/.test(item.fingerprint) &&
    typeof item.source === 'string' && item.source.length <= 50 &&
    typeof item.operation === 'string' && item.operation.length <= 80 &&
    typeof item.category === 'string' && item.category.length <= 80 &&
    typeof item.message === 'string' && item.message.length <= 700 &&
    typeof item.stack === 'string' && item.stack.length <= 3000 &&
    (item.taskId === null || (typeof item.taskId === 'string' && item.taskId.length <= 80)) &&
    Number.isFinite(item.firstSeen) && Number.isFinite(item.lastSeen) &&
    Number.isInteger(item.occurrences) && item.occurrences >= 1 &&
    item.diagnosis && typeof item.diagnosis === 'object' && !Array.isArray(item.diagnosis)
  );
}

async function load() {
  if (loaded) return;
  // Do not mark the store loaded until its contents have been validated. A
  // malformed file must block writes rather than being silently replaced.
  const parsed = await readNOVAJsonFile(STORE, {
    maxBytes: MAX_STORE_BYTES,
    validate: validHistory,
    emptyValue: () => []
  });
  history = parsed.slice(-MAX_ERRORS);
  loaded = true;
}

async function persist() {
  await writeNOVAJsonFile(STORE, history, MAX_STORE_BYTES);
}

export async function recordSentinelError({
  source = 'unknown',
  operation = 'unknown',
  error,
  status = null,
  taskId = null
} = {}) {
  try {
    await load();

    const message = clean(
      error instanceof Error ? error.message : error,
      700
    );
    const stack = error instanceof Error ? clean(error.stack, 3000) : '';

    const category = classify(message, Number(status) || null, source);
    const diagnosis = diagnose(category, message, Number(status) || null, source);

    const fingerprint = crypto
      .createHash('sha256')
      .update([source, operation, category, message].join('|'))
      .digest('hex')
      .slice(0, 24);

    const existing = history.find(item => item.fingerprint === fingerprint);

    if (existing) {
      existing.occurrences += 1;
      existing.lastSeen = Date.now();
      if (stack) existing.stack = stack;
    } else {
      history.push({
        id: crypto.randomUUID(),
        fingerprint,
        source: clean(source, 50),
        operation: clean(operation, 80),
        category,
        message,
        stack,
        taskId: taskId ? clean(taskId, 80) : null,
        firstSeen: Date.now(),
        lastSeen: Date.now(),
        occurrences: 1,
        diagnosis
      });
    }

    history = history.slice(-MAX_ERRORS);

    writeQueue = serializeNOVAFileWrite(STORE, persist);
    await writeQueue;

    return { category, fingerprint, diagnosis };
  } catch (failure) {
    console.error('[SENTINEL] Error recording failed:', clean(failure.message));
    return null;
  }
}

export async function getSentinelHistory(limit = 50) {
  await load();
  const count = Math.max(1, Math.min(100, Number(limit) || 50));

  return history.slice(-count).reverse().map(item => ({ ...item }));
}


export async function getSentinelErrorById(id) {
  await load();
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) return null;
  const item = history.find(entry => entry.id === id);
  return item ? { ...item, diagnosis: { ...item.diagnosis } } : null;
}

export async function getSentinelSummary() {
  await load();

  const counts = {};
  for (const item of history) {
    counts[item.category] = (counts[item.category] || 0) + item.occurrences;
  }

  return {
    total: history.reduce((sum, item) => sum + item.occurrences, 0),
    uniqueErrors: history.length,
    categories: counts,
    latest: history.length ? history[history.length - 1].lastSeen : null
  };
}
