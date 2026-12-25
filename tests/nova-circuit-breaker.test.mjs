import assert from 'node:assert/strict';
import { createNOVACircuitBreaker } from '../server/nova-circuit-breaker.js';

let now = 1000;
const breaker = createNOVACircuitBreaker({
  failureThreshold: 2,
  resetAfterMs: 5000,
  now: () => now
});

assert.equal(breaker.canRequest('groq'), true);
breaker.recordFailure('groq');
assert.equal(breaker.canRequest('groq'), true, 'one failure must not open the circuit');
breaker.recordFailure('groq');
assert.equal(breaker.canRequest('groq'), false, 'threshold failures open the circuit');
assert.equal(breaker.snapshot('groq').open, true);

now += 4999;
assert.equal(breaker.canRequest('groq'), false, 'open circuit waits for cooldown');
now += 1;
assert.equal(breaker.canRequest('groq'), true, 'cooldown permits a probe request');
breaker.recordSuccess('groq');
assert.deepEqual(breaker.snapshot('groq'), { failures: 0, open: false, successes: 1 });

breaker.recordFailure('gemini');
assert.equal(breaker.canRequest('gemini'), true, 'provider states are independent');
assert.throws(() => breaker.canRequest(''), /provider key/);
assert.throws(() => createNOVACircuitBreaker({ failureThreshold: 0 }), /failureThreshold/);
console.log('NOVA provider circuit breaker tests passed');
