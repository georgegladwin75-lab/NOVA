import assert from 'node:assert/strict';
import { createNOVADraftHistoryHandler } from '../server/nova-draft-history-route.js';

function response() {
  return {
    statusCode: 200,
    payload: undefined,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.payload = value; return this; }
  };
}

const calls = [];
const handler = createNOVADraftHistoryHandler({
  async listHistory(options) {
    calls.push(options);
    return [{ id: 'draft-safe-ref', status: 'sent' }];
  }
});

{
  const res = response();
  await handler({ auth: { kind: 'paired-device' }, query: {} }, res);
  assert.equal(res.statusCode, 403);
  assert.equal(calls.length, 0, 'unauthorized requests must not read history');
}

{
  const res = response();
  await handler({ auth: { kind: 'master' }, query: {} }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.at(-1), { limit: 100 });
  assert.equal(res.payload.events[0].id, 'draft-safe-ref');
}

{
  const res = response();
  await handler({ auth: { kind: 'master' }, query: { limit: '25' } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls.at(-1), { limit: 25 });
}

for (const limit of ['0', '201', '1.5', 'nope']) {
  const before = calls.length;
  const res = response();
  await handler({ auth: { kind: 'master' }, query: { limit } }, res);
  assert.equal(res.statusCode, 400);
  assert.equal(calls.length, before, 'invalid limits must not read history');
}

{
  const unavailable = createNOVADraftHistoryHandler({
    async listHistory() { throw new Error('private storage details'); }
  });
  const res = response();
  await unavailable({ auth: { kind: 'master' }, query: {} }, res);
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.payload, { error: 'Outbound action history is temporarily unavailable.' });
}

assert.throws(() => createNOVADraftHistoryHandler({}), /reader is required/);
console.log('NOVA outbound draft history route tests passed.');
