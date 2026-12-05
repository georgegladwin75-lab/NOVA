import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-reviewed-knowledge-'));
process.env.NOVA_REVIEW_STORE_PATH = path.join(directory, 'journal.json');
const store = await import('../server/nova-reviewed-knowledge.js');

const claim = 'A reviewed evidence statement long enough to pass the minimum claim length.';
const base = {
  claim, source: 'https://example.org/report', verdict: 'supports',
  rationale: 'The cited paragraph directly supports this carefully bounded statement.',
  reviewedBy: 'master-test', reviewedAt: '2026-12-04T12:00:00.000Z'
};

try {
  assert.deepEqual(await store.listNOVAReviewedKnowledge(), []);
  const first = await store.appendNOVAReviewedKnowledge(base);
  assert.match(first.reviewId, /^[0-9a-f-]{36}$/);
  assert.equal((await store.listNOVAReviewedKnowledge()).length, 1);

  const second = await store.appendNOVAReviewedKnowledge({
    ...base, verdict: 'contradicts', source: 'https://example.org/other'
  });
  assert.equal((await store.listNOVAReviewedKnowledge()).length, 2);

  const corrected = await store.correctNOVAReviewedKnowledge(first.reviewId, {
    verdict: 'contradicts',
    rationale: 'A later careful re-check shows the cited text contradicts the claim.',
    reviewedBy: 'master-corrector',
    reviewedAt: '2026-12-04T13:00:00.000Z'
  });
  assert.equal(corrected.supersedes, first.reviewId);
  assert.notEqual(corrected.reviewId, first.reviewId);
  assert.equal(corrected.verdict, 'contradicts');
  const afterCorrection = await store.listNOVAReviewedKnowledge();
  assert.deepEqual(afterCorrection.map(item => item.reviewId), [second.reviewId, corrected.reviewId]);
  await assert.rejects(() => store.correctNOVAReviewedKnowledge(first.reviewId, {
    verdict: 'supports', rationale: 'This correction should not apply twice.',
    reviewedBy: 'master-corrector', reviewedAt: '2026-12-04T13:05:00.000Z'
  }), /review_not_found/);

  const revoked = await store.revokeNOVAReviewedKnowledge(corrected.reviewId, 'master-test');
  assert.equal(revoked.revoked, true);
  const remaining = await store.listNOVAReviewedKnowledge();
  assert.deepEqual(remaining.map(item => item.reviewId), [second.reviewId]);

  const history = await store.listNOVAReviewedKnowledge({ includeRevoked: true });
  assert.equal(history.length, 3);
  assert.equal(history.find(item => item.reviewId === first.reviewId).superseded, true);
  assert.equal(history.find(item => item.reviewId === first.reviewId).replacementReviewId, corrected.reviewId);
  assert.equal(history.find(item => item.reviewId === corrected.reviewId).revoked, true);

  await assert.rejects(() => store.appendNOVAReviewedKnowledge({ ...base, source: 'file:///private' }));
  await assert.rejects(() => store.appendNOVAReviewedKnowledge({ ...base, verdict: 'verified' }));
  await assert.rejects(() => store.revokeNOVAReviewedKnowledge('not-found', 'master-test'));

  // A second module instance must share the same per-file write queue.
  const parallelStore = await import('../server/nova-reviewed-knowledge.js?parallel=1');
  const concurrent = await Promise.all(Array.from({ length: 30 }, (_, index) =>
    (index % 2 ? store : parallelStore).appendNOVAReviewedKnowledge({
      ...base, source: `https://example.org/source-${index}`,
      rationale: 'A distinct review rationale with sufficient explanatory detail.'
    })
  ));
  assert.equal(concurrent.length, 30);
  assert.equal((await store.listNOVAReviewedKnowledge()).length, 31);

  const retrieved = await store.searchNOVAReviewedKnowledge('reviewed evidence statement', 10);
  assert.ok(retrieved.length > 0);
  assert.ok(retrieved.length <= 10);
  assert.ok(retrieved.every(item => item.notice.includes('not proof of truth')));
  assert.ok(!retrieved.some(item => [first.reviewId, corrected.reviewId].includes(item.reviewId)));
  assert.deepEqual(await store.searchNOVAReviewedKnowledge('astronomy unrelated subject'), []);
  assert.deepEqual(await store.searchNOVAReviewedKnowledge('port'), [], 'retrieval must match whole tokens, not substrings');
  assert.equal((await store.searchNOVAReviewedKnowledge('reviewed evidence statement', 100)).length, 10, 'retrieval must enforce its hard maximum');

  await fs.writeFile(process.env.NOVA_REVIEW_STORE_PATH, JSON.stringify({ version: 1, events: [{ type: 'review' }] }));
  await assert.rejects(() => store.listNOVAReviewedKnowledge());
  await fs.writeFile(process.env.NOVA_REVIEW_STORE_PATH, '{broken json');
  await assert.rejects(() => store.listNOVAReviewedKnowledge());

  await fs.writeFile(process.env.NOVA_REVIEW_STORE_PATH, JSON.stringify({
    version: 1,
    events: [{
      type: 'review', recordedAt: new Date().toISOString(),
      review: { ...base, reviewId: '11111111-1111-4111-8111-111111111111',
        unexpectedPrivateField: 'must be rejected' }
    }]
  }));
  await assert.rejects(() => store.listNOVAReviewedKnowledge(),
    /journal_schema_invalid/);

  await fs.writeFile(process.env.NOVA_REVIEW_STORE_PATH, JSON.stringify({
    version: 1,
    events: [{
      type: 'supersede',
      reviewId: '11111111-1111-4111-8111-111111111111',
      replacementReviewId: '22222222-2222-4222-8222-222222222222',
      supersededBy: 'master-test',
      supersededAt: new Date().toISOString()
    }]
  }));
  await assert.rejects(() => store.listNOVAReviewedKnowledge(),
    /journal_schema_invalid/);
  console.log('NOVA reviewed knowledge persistence tests passed.');
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
