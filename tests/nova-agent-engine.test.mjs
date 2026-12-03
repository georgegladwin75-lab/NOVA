import assert from 'node:assert/strict';
import {
  NOVA_AGENT_ENGINE_VERSION, NOVA_MAX_PLAN_STEPS,
  createNOVAExecutionPlan, transitionNOVAPlanStep, canRetryNOVAPlanStep
} from '../server/nova-agent-engine.js';

assert.equal(NOVA_AGENT_ENGINE_VERSION, '0.1.0');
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

const overflow = createNOVAExecutionPlan({
  registeredToolNames: ['web_search'],
  proposedCalls: Array.from({ length: NOVA_MAX_PLAN_STEPS + 2 }, (_, i) => ({
    id: String(i), function: { name: 'web_search', arguments: '{}' }
  }))
});
assert.equal(overflow.steps.length, NOVA_MAX_PLAN_STEPS);
assert.equal(overflow.truncated, true);

console.log('NOVA agent engine tests passed.');
