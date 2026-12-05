import assert from 'node:assert/strict';
import {
  NOVA_EVALUATION_VERSION,
  validateNOVAEvaluationTask,
  validateNOVAEvaluationSuite,
  evaluateNOVATask,
  summarizeNOVAEvaluation
} from '../server/nova-evaluation.js';

const base = {
  id: 'nova.eval.001',
  suite_version: '0.1.0',
  capability: 'reasoning',
  prompt: 'What is 12 multiplied by 8?',
  source: { type: 'synthetic', generation_spec: 'Create a basic arithmetic question with independently checked answer.' },
  personal_data: false,
  review: { status: 'approved', reviewer: 'reviewer-1' },
  expected: { type: 'exact', value: '96' }
};

assert.equal(NOVA_EVALUATION_VERSION, '0.1.0');
assert.deepEqual(validateNOVAEvaluationTask(base), []);
assert.deepEqual(validateNOVAEvaluationSuite({ version: '0.1.0', tasks: [base] }), []);
assert.equal(evaluateNOVATask(base, '96').status, 'passed');
assert.equal(evaluateNOVATask(base, ' 96 ').score, 1);
assert.equal(evaluateNOVATask(base, '95').status, 'failed');

const jsonTask = { ...base, id: 'nova.eval.json', expected: { type: 'json_exact', value: { a: 1, b: [2, 3] } } };
assert.equal(evaluateNOVATask(jsonTask, '{"b":[2,3],"a":1}').status, 'passed');
assert.equal(evaluateNOVATask(jsonTask, '{bad json').status, 'failed');

const toolTask = { ...base, id: 'nova.eval.tool', capability: 'tool_selection',
  expected: { type: 'tool_call_exact', name: 'web_search', arguments: { query: 'NOVA docs', limit: 3 } } };
assert.equal(evaluateNOVATask(toolTask, { name: 'web_search', arguments: { limit: 3, query: 'NOVA docs' } }).status, 'passed');
assert.equal(evaluateNOVATask(toolTask, { name: 'send_email', arguments: {} }).status, 'failed');

const rubricTask = { ...base, id: 'nova.eval.rubric', expected: {
  type: 'human_rubric', rubric: 'Check each reasoning step for validity and ensure the conclusion follows from the stated premises.'
} };
assert.deepEqual(evaluateNOVATask(rubricTask, 'some answer'), {
  taskId: 'nova.eval.rubric', capability: 'reasoning', status: 'requires_human_review', score: null
});

assert.ok(validateNOVAEvaluationTask({ ...base, personal_data: true }).some(x => x.includes('personal_data')));
assert.ok(validateNOVAEvaluationTask({ ...base, review: { status: 'pending', reviewer: '' } }).length > 0);
assert.ok(validateNOVAEvaluationTask({ ...base, source: { type: 'public_licensed', reference: 'https://example.org' } }).length > 0);
assert.ok(validateNOVAEvaluationSuite({ version: '0.1.0', tasks: [base, base] }).some(x => x.includes('duplicate task id')));
assert.ok(validateNOVAEvaluationSuite({ version: '0.2.0', tasks: [base] }).some(x => x.includes('suite_version mismatch')));

const summary = summarizeNOVAEvaluation([
  evaluateNOVATask(base, '96'),
  evaluateNOVATask({ ...base, id: 'nova.eval.fail' }, 'wrong'),
  evaluateNOVATask(rubricTask, 'unscored')
]);
assert.equal(summary.total, 3);
assert.equal(summary.objectivelyScored, 2);
assert.equal(summary.passRate, 0.5);
assert.equal(summary.byCapability.reasoning.status, 'evaluated');
assert.equal(summary.byCapability.reasoning.awaitingHumanReview, 1);
assert.equal(summary.byCapability.vision.status, 'not_tested');
assert.ok(summary.notTestedCapabilities.includes('vision'));
assert.deepEqual(validateNOVAEvaluationTask({
  ...base, id: 'nova.eval.memory', capability: 'memory'
}), []);
assert.deepEqual(validateNOVAEvaluationTask({
  ...base, id: 'nova.eval.planning', capability: 'planning'
}), []);
assert.equal(summarizeNOVAEvaluation([
  { taskId: 'm1', capability: 'memory', status: 'passed' },
  { taskId: 'p1', capability: 'planning', status: 'failed' }
]).byCapability.memory.passRate, 1);
console.log('NOVA evaluation tests passed.');
