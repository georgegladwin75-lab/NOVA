import assert from 'node:assert/strict';
import express from 'express';
import { createNOVAPCCompanionHttpRouter } from '../server/nova-pc-companion-http-route.js';

const calls = [];
const transport = {
  async poll(input) {
    calls.push({ kind: 'poll', ...input });
    return { status: 200, body: { jobs: [] } };
  },
  async complete(input) {
    calls.push({ kind: 'complete', ...input });
    return { status: 200, body: { completion: { status: 'completed' } } };
  }
};
const app = express();
app.use(express.json({
  verify(req, res, buffer) {
    if (req.originalUrl.startsWith('/api/pc/')) req.rawBody = buffer.toString('utf8');
  }
}));
app.use('/api/pc/companion', createNOVAPCCompanionHttpRouter(express, { transport }));
const server = app.listen(0, '127.0.0.1');
try {
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/api/pc/companion`;
  const headers = {
    'content-type': 'application/json',
    'x-nova-pc-token': 'npc_' + 'a'.repeat(48),
    'x-nova-pc-timestamp': String(Date.now()),
    'x-nova-pc-nonce': 'nonce_abcdefghijklmnop',
    'x-nova-pc-signature': 'b'.repeat(64)
  };
  const pollBody = '{"limit":2}';
  const poll = await fetch(base + '/poll', { method: 'POST', headers, body: pollBody });
  assert.equal(poll.status, 200);
  assert.deepEqual(calls[0], {
    kind: 'poll',
    signedRequest: {
      token: headers['x-nova-pc-token'],
      timestamp: Number(headers['x-nova-pc-timestamp']),
      nonce: headers['x-nova-pc-nonce'],
      signature: headers['x-nova-pc-signature'],
      method: 'POST',
      path: '/api/pc/companion/poll',
      body: pollBody
    },
    body: { limit: 2 }
  });

  const completeBody = '{"result":{"origin":"https://example.com","definition":{"path":"/v1"}}}';
  const complete = await fetch(base + '/jobs/job-12345678/complete', {
    method: 'POST', headers, body: completeBody
  });
  assert.equal(complete.status, 200);
  assert.equal(calls[1].signedRequest.path, '/api/pc/companion/jobs/job-12345678/complete');
  assert.equal(calls[1].signedRequest.body, completeBody);
  assert.equal(calls[1].jobId, 'job-12345678');
  assert.deepEqual(calls[1].result, { origin: 'https://example.com', definition: { path: '/v1' } });

  const invalid = await fetch(base + '/jobs/job-12345678/complete', {
    method: 'POST', headers, body: '{"result":{},"deviceId":"spoofed"}'
  });
  assert.equal(invalid.status, 400);
  assert.equal(calls.length, 2);
} finally {
  await new Promise(resolve => server.close(resolve));
}
console.log('NOVA PC Companion HTTP route tests passed.');
