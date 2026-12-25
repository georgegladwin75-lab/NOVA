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

{
  let finish;
  const metrics = createRequestMetrics({ capacity: 5, now: () => 10 });
  const req = { method: 'GET', path: '/api/private-user-id?token=hidden', baseUrl: '', route: undefined };
  const res = { statusCode: 404, once: (event, callback) => { assert.equal(event, 'finish'); finish = callback; } };
  let nextCalled = false;
  metrics.middleware(req, res, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  finish();
  assert.equal(metrics.snapshot().windowSize, 1);
  assert.equal(metrics.snapshot().p95Ms, 0);
  assert.equal(metrics.record({ method: 'GET', route: 'unmatched', status: 404, durationMs: 0 }).route, 'unmatched');
}

console.log('NOVA request metrics tests passed');
