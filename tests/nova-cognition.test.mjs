import assert from 'node:assert/strict';
import {
  NOVA_COGNITION_VERSION, NOVA_WORKING_MEMORY_LIMIT, NOVA_MAX_GOALS,
  createNOVAWorkspace, addNOVAWorkingMemory, addNOVAGoal,
  transitionNOVAGoal, addNOVAEvidence, recordNOVAToolEvidence, buildNOVACognitiveFrame, updateNOVARuntimeProfile,
  attachNOVALongTermMemory, deriveNOVAInteractionState,
  assessNOVAEvidenceFreshness, findNOVAEvidenceConflicts, assessNOVASourceQuality, extractNOVACandidateClaims, compareNOVACandidateSources,
  reviewNOVACognitiveOutput
} from '../server/nova-cognition.js';

const workspace = createNOVAWorkspace({
  goal: 'Design a safe hybrid cognitive architecture',
  profile: 'reasoning',
  now: '2026-12-04T10:00:00.000Z'
});
assert.equal(workspace.version, NOVA_COGNITION_VERSION);
assert.equal(workspace.scope, 'single-request');
assert.equal(workspace.selfModel.consciousnessStatus.includes('not established'), true);

const withApprovedMemory = attachNOVALongTermMemory(workspace, [
  'Preference: concise answers',
  'Goal: finish NOVA Android assistant',
  'How to: review logs before changing code',
  'Last week I tested the file picker',
  'NOVA is an independent application-owned assistant',
  'api_key=supersecretcredential',
  'contact me at person@example.com'
]);
assert.equal(withApprovedMemory.longTermMemory.length, 5);
assert.deepEqual(withApprovedMemory.longTermMemory.map(item => item.category), [
  'preference', 'goal', 'procedural', 'episodic', 'semantic'
]);
assert.match(buildNOVACognitiveFrame(withApprovedMemory), /USER-APPROVED LONG-TERM MEMORY/);
assert.match(buildNOVACognitiveFrame(withApprovedMemory), /PREFERENCE:/);
assert.match(buildNOVACognitiveFrame(withApprovedMemory), /GOAL:/);
assert.equal(deriveNOVAInteractionState('I am worried and confused').responseStyle, 'empathetic-support');
assert.equal(deriveNOVAInteractionState('Urgent, help now').urgency, 'urgent');
assert.equal(deriveNOVAInteractionState('Hello').subjectiveFeeling, false);

let next = workspace;
for (let i = 0; i < NOVA_WORKING_MEMORY_LIMIT + 3; i++) {
  next = addNOVAWorkingMemory(next, { content: 'observation-' + i, provenance: 'tool-result', confidence: 1.5 });
}
assert.equal(next.workingMemory.length, NOVA_WORKING_MEMORY_LIMIT);
assert.equal(next.workingMemory.at(-1).content, 'observation-' + (NOVA_WORKING_MEMORY_LIMIT + 2));
assert.equal(next.workingMemory.at(-1).confidence, 1);

next = addNOVAWorkingMemory(next, { content: 'secret-like user content', provenance: 'untrusted' });
assert.equal(next.workingMemory.at(-1).provenance, 'model-inference');

for (let i = 0; i < NOVA_MAX_GOALS; i++) next = addNOVAGoal(next, { description: 'goal ' + i });
assert.equal(next.goals.length, NOVA_MAX_GOALS);
assert.equal(addNOVAGoal(next, { description: 'overflow' }).goals.length, NOVA_MAX_GOALS);
next = transitionNOVAGoal(next, 'goal-1', 'completed');
assert.equal(next.goals[0].status, 'completed');
assert.deepEqual(transitionNOVAGoal(next, 'goal-1', 'completed'), next);
assert.throws(() => transitionNOVAGoal(next, 'goal-1', 'active'), /Invalid goal transition/);
let recoveryWorkspace = addNOVAGoal(createNOVAWorkspace(), {
  id: 'recoverable-goal', description: 'Recover a blocked task'
});
recoveryWorkspace = transitionNOVAGoal(recoveryWorkspace, 'recoverable-goal', 'blocked');
assert.equal(recoveryWorkspace.goals[0].status, 'blocked');
recoveryWorkspace = transitionNOVAGoal(recoveryWorkspace, 'recoverable-goal', 'active');
recoveryWorkspace = transitionNOVAGoal(recoveryWorkspace, 'recoverable-goal', 'completed');
assert.equal(recoveryWorkspace.goals[0].status, 'completed');
assert.throws(() => transitionNOVAGoal(next, 'missing', 'completed'), /Goal not found/);
assert.throws(() => transitionNOVAGoal(next, 'goal-1', 'unknown'), /Unsupported/);

next = addNOVAEvidence(next, {
  claim: 'The runtime returned model metadata',
  provenance: 'tool-result',
  source: 'runtime status endpoint',
  kind: 'tool-observation',
  observedAt: '2026-12-04T10:01:00.000Z',
  confidence: 0.9
});
assert.equal(next.evidence[0].provenance, 'tool-result');
assert.equal(next.evidence[0].kind, 'tool-observation');
assert.equal(next.evidence[0].observedAt, '2026-12-04T10:01:00.000Z');
const discovery = recordNOVAToolEvidence(workspace, {
  name: 'web_search',
  args: { query: 'NOVA architecture' },
  out: { results: [{ title: 'Candidate', url: 'https://example.com', snippet: 'unverified snippet' }] }
});
assert.equal(discovery.evidence[0].kind, 'search-discovery');
assert.equal(discovery.evidence[0].provenance, 'tool-result');
assert.match(discovery.evidence[0].claim, /unverified/);

const pageRead = recordNOVAToolEvidence(discovery, {
  name: 'fetch_url',
  args: { url: 'https://example.com/page' },
  out: {
    url: 'https://example.com/page',
    canonicalUrl: 'https://example.com/canonical',
    title: 'Example page',
    text: '  Verified   page excerpt describes a concrete system behavior that must be independently checked before it is accepted as a factual conclusion.  '
  }
});
assert.equal(pageRead.evidence.find(item => item.kind === 'source-excerpt').kind, 'source-excerpt');
assert.equal(pageRead.evidence.find(item => item.kind === 'source-excerpt').provenance, 'retrieved-source');
assert.equal(pageRead.evidence.find(item => item.kind === 'source-excerpt').source, 'https://example.com/canonical');
assert.match(pageRead.evidence.find(item => item.kind === 'source-excerpt').claim, /Verified page excerpt/);
const candidateClaims = pageRead.evidence.filter(item => item.kind === 'claim-candidate');
assert.ok(candidateClaims.length > 0);
assert.ok(candidateClaims.every(item => /UNVERIFIED CANDIDATE CLAIM/.test(item.claim)));
assert.ok(candidateClaims.every(item => item.source === 'https://example.com/canonical'));
const repeatedClaim = 'UNVERIFIED CANDIDATE CLAIM (machine-extracted; not fact-checked): "The same sufficiently detailed statement is repeated by multiple pages and still needs independent factual verification."';
const repeatedSources = compareNOVACandidateSources([
  { kind: 'claim-candidate', claim: repeatedClaim, source: 'https://alpha.example/story' },
  { kind: 'claim-candidate', claim: repeatedClaim, source: 'https://alpha.example/copy' },
  { kind: 'claim-candidate', claim: repeatedClaim, source: 'https://beta.example/report' }
]);
assert.equal(repeatedSources.length, 1);
assert.equal(repeatedSources[0].distinctHostCount, 2);
assert.equal(repeatedSources[0].status, 'repeated-across-hosts-unverified');
assert.match(repeatedSources[0].warning, /not proof of source independence/);
assert.equal(compareNOVACandidateSources([
  { kind: 'claim-candidate', claim: repeatedClaim, source: 'file:///private/source' }
]).length, 0);
assert.equal(extractNOVACandidateClaims('Short text.').length, 0);
assert.equal(extractNOVACandidateClaims('A sufficiently long sentence that contains enough words to be considered a possible claim, but still requires independent verification.').length, 1);
assert.equal(recordNOVAToolEvidence(workspace, {
  name: 'web_search', out: { error: 'network failure', results: [] }
}), workspace);


next = updateNOVARuntimeProfile(next, { backend: 'ollama:qwen2.5:7b', availableTools: ['web_search', 'fetch_url', 'web_search'] });
assert.equal(next.selfModel.runtime.verified, true);
assert.deepEqual(next.selfModel.runtime.availableTools, ['web_search', 'fetch_url']);

const frame = buildNOVACognitiveFrame(next);
assert.match(frame, /ollama:qwen2.5:7b/);
assert.match(frame, /fetch_url/);
assert.match(frame, /Current task status: active/);
assert.match(frame, /PERCEIVE/);
assert.match(frame, /ACTIVE GOALS/);
assert.match(frame, /BOUNDED WORKING MEMORY/);
assert.match(frame, /EVIDENCE LEDGER/);
assert.ok(frame.includes('[tool-observation | tool-result | observed: 2026-12-04T10:01:00.000Z | freshness: unknown]'));
assert.match(frame, /MODEL/);
assert.match(frame, /MONITOR/);
assert.match(frame, /not evidence of consciousness/);
assert.match(frame, /must not be written to training data/);

const review = reviewNOVACognitiveOutput({
  response: 'The design uses a request-scoped cognitive workspace.',
  goal: 'Design a safe hybrid cognitive architecture',
  toolLedger: [{ name: 'web_search', status: 'succeeded' }],
  confirmedActions: []
});
assert.equal(review.completed, true);
assert.equal(review.passed, true);
assert.equal(review.checks.find(item => item.id === 'actions-confirmed').passed, true);
assert.equal(review.checks.find(item => item.id === 'goal-addressed').passed, null);
assert.equal(review.uncertainty, 'semantic-review-required');

const invalidLedger = reviewNOVACognitiveOutput({
  response: 'Tool call done.',
  toolLedger: [{ name: 'send_email', status: 'success' }]
});
assert.equal(invalidLedger.passed, false);

const unapprovedAction = reviewNOVACognitiveOutput({
  response: 'Action complete.',
  confirmedActions: [{ confirmed: true, approved: false }]
});
assert.equal(unapprovedAction.passed, false);

const emptyReview = reviewNOVACognitiveOutput({ response: '' });
assert.equal(emptyReview.passed, false);
console.log('NOVA cognition tests passed.');

const freshEvidence = addNOVAEvidence(workspace, {
  claim: 'Service is available', kind: 'tool-observation', provenance: 'retrieved-source',
  source: 'https://status.example/a', observedAt: '2026-12-04T10:00:00.000Z',
  subject: 'service status', position: 'available', freshnessTtlMs: 60 * 60 * 1000
});
assert.equal(assessNOVAEvidenceFreshness(freshEvidence.evidence[0], Date.parse('2026-12-04T10:30:00.000Z')).status, 'fresh');
assert.equal(assessNOVAEvidenceFreshness(freshEvidence.evidence[0], Date.parse('2026-12-04T12:00:00.000Z')).status, 'stale');
assert.equal(assessNOVAEvidenceFreshness(workspace.evidence[0]).status, 'unknown');

const conflicting = addNOVAEvidence(freshEvidence, {
  claim: 'Service is unavailable', kind: 'source-excerpt', provenance: 'retrieved-source',
  source: 'https://status.example/b', observedAt: '2026-12-04T10:05:00.000Z',
  subject: 'service status', position: 'unavailable'
});
assert.equal(findNOVAEvidenceConflicts(conflicting.evidence).length, 1);
assert.equal(findNOVAEvidenceConflicts(freshEvidence.evidence).length, 0);
assert.match(buildNOVACognitiveFrame(conflicting), /STRUCTURED CONTRADICTIONS/);
console.log('NOVA evidence freshness and contradiction tests passed.');

const sourceQuality = assessNOVASourceQuality({
  primarySource: true, publisherType: 'official', authorNamed: true,
  publishedAt: '2026-12-01T00:00:00.000Z',
  retrievedAt: '2026-12-04T00:00:00.000Z',
  corroborationCount: 2
});
assert.equal(sourceQuality.label, 'strong-source-indicators');
assert.equal(sourceQuality.knownFactors, 5);
assert.match(sourceQuality.warning, /does not establish accuracy/);
assert.equal(assessNOVASourceQuality({}).label, 'insufficient-metadata');
const futureDated = assessNOVASourceQuality({
  publishedAt: '2027-01-01T00:00:00.000Z',
  retrievedAt: '2026-12-04T00:00:00.000Z'
});
assert.equal(futureDated.knownFactors, 0);
assert.equal(futureDated.factors.some(item => item.factor === 'recency'), false);
console.log('NOVA source quality heuristic tests passed.');
