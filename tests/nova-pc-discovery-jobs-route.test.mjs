import assert from 'node:assert/strict';
import { createNOVAPCDiscoveryJobsRouter } from '../server/nova-pc-discovery-jobs-route.js';

const routes = new Map();
const fakeExpress = {
  Router() {
    return {
      post(path, handler) { routes.set('POST ' + path, handler); },
      get(path, handler) { routes.set('GET ' + path, handler); }
    };
  }
};
const router = createNOVAPCDiscoveryJobsRouter(fakeExpress);
assert.ok(router);
assert.deepEqual([...routes.keys()].sort(), [
  'GET /', 'GET /:id', 'POST /', 'POST /:id/cancel'
].sort(), 'only phone-safe create/read/cancel routes are exposed');

async function invoke(method, path, req) {
  let status = 200, body;
  const res = {
    status(code) { status = code; return this; },
    json(value) { body = value; return this; }
  };
  await routes.get(method + ' ' + path)(req, res);
  return { status, body };
}

const phone = { kind: 'device', id: 'phone-route-test', name: 'Test phone' };
const created = await invoke('POST', '/', {
  auth: phone,
  body: { targetOrigin: 'https://example.com', purpose: 'Inspect public API' }
});
assert.equal(created.status, 201);
assert.equal(created.body.job.status, 'pending_pc_approval');
const id = created.body.job.id;
assert.equal((await invoke('GET', '/', { auth: phone })).body.jobs.length, 1);
assert.equal((await invoke('GET', '/:id', { auth: phone, params: { id } })).body.job.id, id);
assert.equal((await invoke('POST', '/:id/cancel', { auth: phone, params: { id } })).body.job.status, 'cancelled');

const invalid = await invoke('POST', '/', {
  auth: phone, body: { targetOrigin: 'http://localhost', purpose: 'No' }
});
assert.equal(invalid.status, 400);
console.log('NOVA PC discovery route tests passed.');
