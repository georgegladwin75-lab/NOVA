import assert from 'node:assert/strict';
import { assessNOVACandidateClaims } from '../server/nova-claim-verification.js';

const claim = 'UNVERIFIED CANDIDATE CLAIM (machine-extracted; not fact-checked): "A sufficiently detailed statement about a system that must be independently checked before being accepted."';
const evidence = [
  { kind: 'claim-candidate', claim, source: 'https://primary.example/report' },
  { kind: 'claim-candidate', claim, source: 'https://other.example/copy' }
];

const unreviewed = assessNOVACandidateClaims(evidence, []);
assert.equal(unreviewed.results[0].status, 'unverified');
assert.equal(unreviewed.results[0].candidateSourceCount, 2);
assert.deepEqual(unreviewed.results[0].candidateSources, evidence.map(item => item.source));

const support = {
  claim, source: 'https://primary.example/report', verdict: 'supports',
  reviewedBy: 'human-reviewer', reviewedAt: '2026-12-04T12:00:00.000Z',
  rationale: 'The cited passage directly supports the stated proposition.'
};
const supported = assessNOVACandidateClaims(evidence, [support]);
assert.equal(supported.results[0].status, 'supported-by-reviewed-evidence');
assert.equal(supported.acceptedReviewCount, 1);
assert.equal(supported.results[0].candidateSources.length, 2);

const contradiction = {
  ...support, source: 'https://other.example/copy', verdict: 'contradicts',
  rationale: 'The cited passage explicitly states the opposite.'
};
const mixed = assessNOVACandidateClaims(evidence, [support, contradiction]);
assert.equal(mixed.results[0].status, 'mixed-reviewed-evidence');
assert.equal(mixed.results[0].reviewedSupportCount, 1);
assert.equal(mixed.results[0].reviewedContradictionCount, 1);

const forged = assessNOVACandidateClaims(evidence, [
  { ...support, source: 'https://not-in-ledger.example/fake' },
  { ...support, reviewedBy: '', source: 'https://primary.example/report' },
  { ...support, verdict: 'supports', reviewedAt: 'not-a-date', source: 'https://primary.example/report' },
  { ...support, verdict: 'verified', source: 'https://primary.example/report' },
  { ...support, source: 'file:///private/file' }
]);
assert.equal(forged.acceptedReviewCount, 0);
assert.equal(forged.rejectedReviewCount, 3, 'unrelated reviews are ignored before validation and do not count as rejected candidate assessments');
assert.equal(forged.results[0].status, 'unverified');


const persistedReview = {
  ...support, reviewId: '00000000-0000-4000-8000-000000000001'
};
const persistedExactMatch = assessNOVACandidateClaims(evidence, [persistedReview]);
assert.equal(persistedExactMatch.results[0].status, 'supported-by-reviewed-evidence');
const persistedDifferentSource = assessNOVACandidateClaims(evidence, [{
  ...persistedReview, source: 'https://different.example/unrelated'
}]);
assert.equal(persistedDifferentSource.results[0].status, 'unverified',
  'persisted reviews must not transfer to a source absent from the current evidence ledger');

const unrelatedReviews = Array.from({ length: 120 }, (_, index) => ({
  ...support,
  claim: `A separate unrelated reviewed statement number ${index} with sufficient length.`,
  source: 'https://unrelated.example/report'
}));
const lateRelevantReview = assessNOVACandidateClaims(evidence, [
  ...unrelatedReviews,
  persistedReview
]);
assert.equal(lateRelevantReview.results[0].status, 'supported-by-reviewed-evidence',
  'relevant reviews must not be hidden behind older unrelated journal records');

const empty = assessNOVACandidateClaims(null, null);
assert.deepEqual(empty.results, []);
console.log('NOVA claim verification tests passed.');
