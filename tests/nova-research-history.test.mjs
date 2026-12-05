import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-research-history-'));
process.env.STORAGE_DIR = directory;
const historyPath = path.join(directory, 'data', 'research-history.json');
await fs.mkdir(path.dirname(historyPath), { recursive: true });
const legacy = [{
  id: 'legacy-search',
  timestamp: '2026-12-01T10:00:00.000Z',
  type: 'search',
  status: 'success',
  query: 'NOVA safety',
  results: [{ title: 'NOVA docs', url: 'https://example.com/nova', snippet: 'Safety notes' }],
  error: ''
}];
await fs.writeFile(historyPath, JSON.stringify(legacy), 'utf8');
const history = await import('../server/research-history.js?test=1');

try {
  const before = await history.getResearchHistory('safety');
  assert.equal(before.summary.searchCount, 1);
  assert.equal(before.searches[0].query, 'NOVA safety');

  await history.recordResearchEvent({
    type: 'fetch',
    status: 'success',
    url: 'https://example.com/nova',
    title: 'NOVA docs',
    canonicalUrl: 'https://example.com/nova',
    text: 'A bounded page excerpt.'
  });
  const migrated = JSON.parse(await fs.readFile(historyPath, 'utf8'));
  assert.equal(migrated.version, 1);
  assert.equal(migrated.events.length, 2);

  await assert.rejects(() => history.recordResearchEvent({
    type: 'search',
    status: 'success',
    query: 'private',
    results: [],
    credentials: 'must-not-be-persisted'
  }), /Invalid NOVA research event/);

  const parallel = await import('../server/research-history.js?parallel=1');
  await Promise.all(Array.from({ length: 30 }, (_, index) =>
    (index % 2 ? history : parallel).recordResearchEvent({
      type: 'search',
      status: 'success',
      query: 'parallel query ' + index,
      results: [],
      error: ''
    })
  ));
  const all = await history.getResearchHistory('', 50);
  assert.equal(all.summary.totalEvents, 32);
  assert.equal(all.records.length, 32);
  assert.equal(all.records.some(record => Object.hasOwn(record, 'credentials')), false);

  await fs.writeFile(historyPath, JSON.stringify({
    version: 1,
    events: [{
      ...legacy[0],
      privatePayload: 'unexpected field'
    }]
  }), 'utf8');
  await assert.rejects(() => history.getResearchHistory(), /journal_schema_invalid/);
  await fs.writeFile(historyPath, JSON.stringify({ version: 1, events: [] }), 'utf8');

  await history.recordResearchEvent({
    type: 'fetch', status: 'failed', url: 'file:///private/path', error: 'Blocked protocol'
  });
  const failed = await history.getResearchHistory();
  assert.equal(failed.failedPageReads.length, 1);

  await fs.writeFile(historyPath, '{malformed', 'utf8');
  await assert.rejects(() => history.getResearchHistory(), SyntaxError);

  console.log('NOVA research-history tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
