import assert from 'node:assert/strict';
import { brotliDecompressSync } from 'node:zlib';
import { createBrotliCompression, acceptsBrotli } from '../server/brotli-compression.js';

assert.equal(acceptsBrotli('gzip, br'), true);
assert.equal(acceptsBrotli('br;q=0, gzip'), false);
assert.equal(acceptsBrotli('gzip'), false);

function invoke({ accept = 'br', type = 'application/json', status = 200, method = 'GET', body, headers = {}, compress } = {}) {
  const req = { headers: { 'accept-encoding': accept }, method };
  const stored = { ...headers };
  const res = {
    statusCode: status,
    getHeader(name) { return stored[name.toLowerCase()]; },
    setHeader(name, value) { stored[name.toLowerCase()] = value; },
    hasHeader(name) { return Object.hasOwn(stored, name.toLowerCase()); },
    end(chunk, encoding, callback) {
      this.output = chunk;
      if (typeof encoding === 'function') encoding();
      else if (typeof callback === 'function') callback();
      return this;
    }
  };
  if (type) res.setHeader('content-type', type);
  let calledNext = false;
  createBrotliCompression({ minBytes: 10, ...(compress ? { compress } : {}) })(req, res, () => { calledNext = true; });
  res.end(body);
  return { res, stored, calledNext };
}

const source = Buffer.from(JSON.stringify({ message: 'NOVA '.repeat(1000) }));
const compressed = invoke({ body: source });
assert.equal(compressed.calledNext, true);
assert.equal(compressed.stored['content-encoding'], 'br');
assert.deepEqual(brotliDecompressSync(compressed.res.output), source);
assert.equal(compressed.stored.vary, 'Accept-Encoding');

const plain = invoke({ accept: 'gzip', body: source });
assert.equal(plain.stored['content-encoding'], undefined);
assert.equal(plain.res.output, source);

const tiny = invoke({ body: Buffer.from('{}') });
assert.equal(tiny.stored['content-encoding'], undefined);

const image = invoke({ type: 'image/png', body: source });
assert.equal(image.stored['content-encoding'], undefined);

const noContent = invoke({ status: 204, body: source });
assert.equal(noContent.stored['content-encoding'], undefined);

const existing = invoke({ headers: { 'content-encoding': 'gzip' }, body: source });
assert.equal(existing.stored['content-encoding'], 'gzip');

const failure = invoke({ body: source, compress() { throw new Error('compression failed'); } });
assert.equal(failure.stored['content-encoding'], undefined);
assert.equal(failure.res.output, source);

console.log('NOVA Brotli compression tests passed');
