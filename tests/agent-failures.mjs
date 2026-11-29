import assert from 'node:assert/strict';
import { classifyAgentFailure } from '../server/agent-failures.js';

for (const message of [
  'No AI provider is configured.',
  'HTTP 429 rate limit exceeded',
  'All configured providers are unavailable',
  'Model not found',
  'Network fetch timeout'
]) {
  assert.equal(classifyAgentFailure(new Error(message)), 'provider_unavailable', message);
}
assert.equal(classifyAgentFailure(new Error('Invalid user message')), 'task_failed');
console.log('All agent failure classification tests passed.');
