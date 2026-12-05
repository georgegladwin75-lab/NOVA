import assert from 'node:assert/strict';
import {
  NOVA_AGENT_ENGINE_VERSION, NOVA_MAX_PLAN_STEPS,
  createNOVAExecutionPlan, transitionNOVAPlanStep, canRetryNOVAPlanStep, retryNOVAPlanStep,
  normalizeNOVAToolArguments, NOVA_MAX_TOOL_ARGUMENT_BYTES
} from '../server/nova-agent-engine.js';

assert.equal(NOVA_AGENT_ENGINE_VERSION, '0.1.0');

const sourceArgs = { query: 'hello', limit: 3, filters: { recent: true } };
const safeArgs = normalizeNOVAToolArguments(sourceArgs);
assert.equal(safeArgs.valid, true);
assert.deepEqual(safeArgs.args, sourceArgs);
assert.notEqual(safeArgs.args, sourceArgs);
assert.notEqual(safeArgs.args.filters, sourceArgs.filters);
assert.equal(normalizeNOVAToolArguments('{broken').valid, false);
assert.equal(normalizeNOVAToolArguments('[]').valid, false);
assert.equal(normalizeNOVAToolArguments('{"__proto__":{"polluted":true}}').valid, false);
assert.equal(normalizeNOVAToolArguments('{"constructor":{"prototype":{"polluted":true}}}').valid, false);
assert.equal(normalizeNOVAToolArguments(JSON.stringify({ value: 'x'.repeat(32769) })).valid, false);
assert.equal(normalizeNOVAToolArguments('{"value":"' + 'x'.repeat(NOVA_MAX_TOOL_ARGUMENT_BYTES) + '"}').valid, false);
const cyclicArgs = {}; cyclicArgs.self = cyclicArgs;
assert.equal(normalizeNOVAToolArguments(cyclicArgs).valid, false);
const registered = ['web_search', 'create_pdf', 'send_email'];
const plan = createNOVAExecutionPlan({
  goal: 'Research a topic and prepare a report',
  registeredToolNames: registered,
  proposedCalls: [
    { id: 'call-1', function: { name: 'web_search', arguments: '{"query":"NOVA"}' } },
    { id: 'call-2', function: { name: 'send_email', arguments: '{"to":"x"}' } },
    { id: 'call-3', function: { name: 'unknown_tool', arguments: '{}' } },
    { id: 'call-4', function: { name: 'create_pdf', arguments: '{broken' } }
  ]
});
assert.equal(plan.steps.length, 4);
assert.equal(plan.steps[0].status, 'pending');
assert.equal(plan.steps[1].status, 'blocked');
assert.equal(plan.steps[2].status, 'blocked');
assert.equal(plan.steps[3].status, 'blocked');
assert.match(plan.steps[3].blockedReason, /valid JSON/);

const unsafePlan = createNOVAExecutionPlan({
  registeredToolNames: ['web_search'],
  proposedCalls: [{
    id: 'unsafe-args',
    function: { name: 'web_search', arguments: '{"query":"ok","__proto__":{"polluted":true}}' }
  }]
});
assert.equal(unsafePlan.steps[0].status, 'blocked');
assert.match(unsafePlan.steps[0].blockedReason, /unsafe property/);

let running = transitionNOVAPlanStep(plan, 'call-1', 'running');
assert.equal(running.steps[0].attempts, 1);
let done = transitionNOVAPlanStep(running, 'call-1', 'succeeded', 'Search returned results');
assert.equal(done.steps[0].status, 'succeeded');
assert.throws(() => transitionNOVAPlanStep(done, 'call-1', 'running'), /Terminal/);

let failed = transitionNOVAPlanStep(
  transitionNOVAPlanStep(createNOVAExecutionPlan({
    registeredToolNames: ['web_search'],
    proposedCalls: [{ id: 'retry-me', function: { name: 'web_search', arguments: '{}' } }]
  }), 'retry-me', 'running'),
  'retry-me', 'failed', 'Temporary network issue'
);
assert.equal(canRetryNOVAPlanStep(failed.steps[0]), true);
assert.equal(canRetryNOVAPlanStep({ ...failed.steps[0], attempts: 2 }), false);
assert.equal(canRetryNOVAPlanStep({ ...failed.steps[0], attempts: -1 }), false);
assert.equal(canRetryNOVAPlanStep({ ...failed.steps[0], attempts: 0 }), false);
assert.equal(canRetryNOVAPlanStep({ ...failed.steps[0], attempts: 1.5 }), false);
assert.equal(canRetryNOVAPlanStep({ ...failed.steps[0], attempts: '1' }), false);
const retryQueued = retryNOVAPlanStep(failed, 'retry-me');
assert.equal(retryQueued.status, 'planned');
assert.equal(retryQueued.steps[0].status, 'pending');
assert.equal(retryQueued.steps[0].attempts, 1);
assert.throws(() => retryNOVAPlanStep(retryQueued, 'retry-me'), /not eligible/);
const retryRunning = transitionNOVAPlanStep(retryQueued, 'retry-me', 'running');
assert.equal(retryRunning.steps[0].attempts, 2);
const retryFailed = transitionNOVAPlanStep(retryRunning, 'retry-me', 'failed', 'Still unavailable');
assert.equal(canRetryNOVAPlanStep(retryFailed.steps[0]), false);
assert.throws(() => retryNOVAPlanStep(retryFailed, 'retry-me'), /not eligible/);

let concurrent = createNOVAExecutionPlan({
  registeredToolNames: ['web_search', 'fetch_url'],
  proposedCalls: [
    { id: 'failed-step', function: { name: 'web_search', arguments: '{}' } },
    { id: 'running-step', function: { name: 'fetch_url', arguments: '{}' } }
  ]
});
concurrent = transitionNOVAPlanStep(concurrent, 'failed-step', 'running');
concurrent = transitionNOVAPlanStep(concurrent, 'failed-step', 'failed', 'Temporary failure');
concurrent = transitionNOVAPlanStep(concurrent, 'running-step', 'running');
assert.throws(
  () => retryNOVAPlanStep(concurrent, 'failed-step'),
  /another step is running/
);

const overflow = createNOVAExecutionPlan({
  registeredToolNames: ['web_search'],
  proposedCalls: Array.from({ length: NOVA_MAX_PLAN_STEPS + 2 }, (_, i) => ({
    id: String(i), function: { name: 'web_search', arguments: '{}' }
  }))
});
assert.equal(overflow.steps.length, NOVA_MAX_PLAN_STEPS);
assert.equal(overflow.truncated, true);

console.log('NOVA agent engine tests passed.');
