import assert from 'node:assert/strict';
import { createRequestMetrics } from '../server/jarvis/request-metrics.js';

{
  let clock = 0;
  const metrics = createRequestMetrics({ capacity: 3, now: () => clock });
  metrics.record({ method: 'GET', route: '/api/status', status: 200, durationMs: 10 });
  metrics.record({ method: 'POST', route: '/api/agent/:id', status: 503, durationMs: 30 });
  metrics.record({ method: 'GET', route: '/api/status', status: 200, durationMs: 20 });
  let snapshot = metrics.snapshot();
  assert.equal(snapshot.windowSize, 3);
  assert.equal(snapshot.totalRequests, 3);
  assert.equal(snapshot.serverErrors, 1);
  assert.equal(snapshot.p50Ms, 20);
  assert.equal(snapshot.p95Ms, 30);
  metrics.record({ method: 'GET', route: '/api/status', status: 200, durationMs: 40 });
  snapshot = metrics.snapshot();
  assert.equal(snapshot.windowSize, 3, 'the sample buffer remains bounded');
  assert.equal(snapshot.totalRequests, 4);
  assert.equal(snapshot.p50Ms, 30);
  assert.equal(snapshot.p95Ms, 40);
}

console.log('NOVA request metrics tests passed');
