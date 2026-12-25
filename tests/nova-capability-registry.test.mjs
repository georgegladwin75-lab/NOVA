import test from 'node:test';
import assert from 'node:assert/strict';
import { NOVA_CAPABILITIES, listNOVACapabilities, getNOVACapabilitySummary } from '../server/nova-capability-registry.js';

test('capability catalogue has unique ids and valid statuses', () => {
  const ids = NOVA_CAPABILITIES.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const item of NOVA_CAPABILITIES) {
    assert.ok(['implemented', 'partial', 'planned'].includes(item.status));
    assert.ok(item.name && item.category && item.detail);
    assert.ok(Array.isArray(item.tools));
  }
});

test('capability summary counts every catalogue entry', () => {
  const summary = getNOVACapabilitySummary();
  assert.equal(summary.total, NOVA_CAPABILITIES.length);
  assert.equal(summary.implemented + summary.partial + summary.planned, summary.total);
});

test('capability catalogue filters by category, status and query', () => {
  assert.ok(listNOVACapabilities({ category: 'files' }).length > 0);
  assert.ok(listNOVACapabilities({ status: 'planned' }).length > 0);
  assert.ok(listNOVACapabilities({ query: 'Gmail' }).some(item => item.id === 'google-read'));
  assert.deepEqual(listNOVACapabilities({ category: 'unknown' }), []);
});
