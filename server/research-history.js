import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR } from './paths.js';

const HISTORY_FILE = path.join(DATA_DIR, 'research-history.json');
const MAX_RECORDS = 1000;

async function readHistory() {
  try {
    const data = await fs.readFile(HISTORY_FILE, 'utf8');
    const parsed = JSON.parse(data);
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

export async function recordResearchEvent(event) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const records = await readHistory();

  records.push({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    ...event
  });

  const bounded = records.slice(-MAX_RECORDS);
  const tempFile = `${HISTORY_FILE}.${process.pid}.tmp`;

  await fs.writeFile(tempFile, JSON.stringify(bounded, null, 2), 'utf8');
  await fs.rename(tempFile, HISTORY_FILE);

  return true;
}

export async function getResearchHistory(query = '', limit = 30) {
  const records = await readHistory();
  const terms = String(query).toLowerCase().trim().split(/\s+/).filter(Boolean);
  const max = Math.min(50, Math.max(1, Number(limit) || 30));

  let filtered = records;

  if (terms.length) {
    const matchingSearches = records.filter(record => {
      if (record.type !== 'search') return false;
      const searchable = [
        record.query,
        ...(record.results || []).flatMap(item =>
          [item.title, item.url, item.snippet]
        )
      ].join(' ').toLowerCase();
      return terms.every(term => searchable.includes(term));
    });

    const relatedUrls = new Set(
      matchingSearches.flatMap(record =>
        (record.results || []).map(item => item.url).filter(Boolean)
      )
    );

    filtered = records.filter(record =>
      matchingSearches.includes(record) ||
      (record.type === 'fetch' && relatedUrls.has(record.url))
    );
  }

  const searches = filtered.filter(r => r.type === 'search');
  const successfulReads = filtered.filter(
    r => r.type === 'fetch' && r.status === 'success'
  );
  const failedReads = filtered.filter(
    r => r.type === 'fetch' && r.status === 'failed'
  );

  return {
    summary: {
      totalEvents: filtered.length,
      searchCount: searches.length,
      successfulPageReads: successfulReads.length,
      failedPageReads: failedReads.length
    },
    searches: searches.map(r => ({
      timestamp: r.timestamp,
      query: r.query || '',
      status: r.status,
      results: (r.results || []).map(item => ({
        title: item.title || '',
        url: item.url || ''
      }))
    })),
    successfullyReadPages: successfulReads.map(r => ({
      timestamp: r.timestamp,
      title: r.title || '',
      url: r.url || '',
      canonicalUrl: r.canonicalUrl || ''
    })),
    failedPageReads: failedReads.map(r => ({
      timestamp: r.timestamp,
      url: r.url || '',
      error: r.error || 'Unknown error'
    })),
    totalMatches: filtered.length,
    records: filtered.slice(-max).map(record => ({
      ...record,
      text: String(record.text || '').slice(0, 2500),
      snippet: String(record.snippet || '').slice(0, 1000)
    }))
  };
}
