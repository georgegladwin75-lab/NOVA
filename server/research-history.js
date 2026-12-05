import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';
import { readNOVAJsonFile, writeNOVAJsonFile, serializeNOVAFileWrite } from './nova-journal-store.js';

const HISTORY_FILE = path.resolve(DATA_DIR, 'research-history.json');
const MAX_RECORDS = 1000;
const MAX_BYTES = 4 * 1024 * 1024;

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).every(key => keys.includes(key)) &&
    keys.every(key => Object.hasOwn(value, key));
}

function boundedString(value, max, { empty = true } = {}) {
  return typeof value === 'string' && value.length <= max && (empty || value.trim().length > 0);
}

function validUrl(value, { empty = false } = {}) {
  if (empty && value === '') return true;
  if (!boundedString(value, 2000, { empty: false })) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function validResult(item) {
  return exactKeys(item, ['title', 'url', 'snippet']) &&
    boundedString(item.title, 200) &&
    validUrl(item.url) &&
    boundedString(item.snippet, 1000);
}

function validEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event) ||
      !boundedString(event.id, 80, { empty: false }) ||
      typeof event.timestamp !== 'string' ||
      !Number.isFinite(Date.parse(event.timestamp)) ||
      new Date(event.timestamp).toISOString() !== event.timestamp) return false;

  if (event.type === 'search') {
    const allowed = ['id', 'timestamp', 'type', 'status', 'query', 'results', 'error'];
    return Object.keys(event).every(key => allowed.includes(key)) &&
      ['id', 'timestamp', 'type', 'status', 'query', 'results'].every(key => Object.hasOwn(event, key)) &&
      ['success', 'failed'].includes(event.status) &&
      boundedString(event.query, 1000) &&
      Array.isArray(event.results) && event.results.length <= 10 &&
      event.results.every(validResult) &&
      (event.error === undefined || boundedString(event.error, 500));
  }

  if (event.type === 'fetch' && event.status === 'failed') {
    return exactKeys(event, ['id', 'timestamp', 'type', 'status', 'url', 'error']) &&
      boundedString(event.url, 2000) && boundedString(event.error, 500, { empty: false });
  }

  if (event.type === 'fetch' && event.status === 'success') {
    return exactKeys(event, ['id', 'timestamp', 'type', 'status', 'url', 'title', 'canonicalUrl', 'text']) &&
      validUrl(event.url) &&
      boundedString(event.title, 200) &&
      validUrl(event.canonicalUrl, { empty: true }) &&
      boundedString(event.text, 2500);
  }

  return false;
}

function validStore(value) {
  if (Array.isArray(value)) {
    return value.length <= MAX_RECORDS && value.every(validEvent);
  }
  return exactKeys(value, ['version', 'events']) &&
    value.version === 1 && Array.isArray(value.events) &&
    value.events.length <= MAX_RECORDS && value.events.every(validEvent);
}

async function readHistory() {
  const parsed = await readNOVAJsonFile(HISTORY_FILE, {
    maxBytes: MAX_BYTES,
    validate: validStore,
    emptyValue: () => ({ version: 1, events: [] })
  });
  // Accept the previous array format for a safe, one-way migration on the next write.
  return Array.isArray(parsed) ? { version: 1, events: parsed } : parsed;
}

export async function recordResearchEvent(event) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) {
    throw new Error('Invalid NOVA research event');
  }
  return serializeNOVAFileWrite(HISTORY_FILE, async () => {
    const records = await readHistory();
    const record = {
      ...event,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString()
    };
    if (!validEvent(record)) throw new Error('Invalid NOVA research event');
    records.events.push(record);
    records.events = records.events.slice(-MAX_RECORDS);
    await writeNOVAJsonFile(HISTORY_FILE, records, MAX_BYTES);
    return true;
  });
}

export async function getResearchHistory(query = '', limit = 30) {
  const { events: records } = await readHistory();
  const terms = String(query).toLowerCase().trim().split(/\\s+/).filter(Boolean);
  const max = Math.min(50, Math.max(1, Number(limit) || 30));

  let filtered = records;

  if (terms.length) {
    const matchingSearches = records.filter(record => {
      if (record.type !== 'search') return false;
      const searchable = [
        record.query,
        ...record.results.flatMap(item => [item.title, item.url, item.snippet])
      ].join(' ').toLowerCase();
      return terms.every(term => searchable.includes(term));
    });

    const relatedUrls = new Set(
      matchingSearches.flatMap(record => record.results.map(item => item.url))
    );

    filtered = records.filter(record =>
      matchingSearches.includes(record) ||
      (record.type === 'fetch' && relatedUrls.has(record.url))
    );
  }

  const searches = filtered.filter(record => record.type === 'search');
  const successfulReads = filtered.filter(
    record => record.type === 'fetch' && record.status === 'success'
  );
  const failedReads = filtered.filter(
    record => record.type === 'fetch' && record.status === 'failed'
  );

  return {
    summary: {
      totalEvents: filtered.length,
      searchCount: searches.length,
      successfulPageReads: successfulReads.length,
      failedPageReads: failedReads.length
    },
    searches: searches.map(record => ({
      timestamp: record.timestamp,
      query: record.query,
      status: record.status,
      results: record.results.map(item => ({ title: item.title, url: item.url }))
    })),
    successfullyReadPages: successfulReads.map(record => ({
      timestamp: record.timestamp,
      title: record.title,
      url: record.url,
      canonicalUrl: record.canonicalUrl
    })),
    failedPageReads: failedReads.map(record => ({
      timestamp: record.timestamp,
      url: record.url,
      error: record.error
    })),
    totalMatches: filtered.length,
    records: filtered.slice(-max).map(record => ({
      ...record,
      text: String(record.text || '').slice(0, 2500),
      snippet: String(record.snippet || '').slice(0, 1000)
    }))
  };
}
