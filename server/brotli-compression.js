import { brotliCompressSync } from 'node:zlib';

const MIN_BYTES = 1024;
const COMPRESSIBLE = /^(?:text\/(?:plain|html|css|javascript|xml)|application\/(?:json|javascript|xml|problem\+json|svg\+xml))(?:\s*;|$)/i;

function acceptsBrotli(header = '') {
  return String(header).split(',').some(part => {
    const [name, ...params] = part.trim().toLowerCase().split(';').map(x => x.trim());
    if (name !== 'br') return false;
    const q = params.find(x => x.startsWith('q='));
    return !q || Number(q.slice(2)) > 0;
  });
}

/**
 * Small response-only Brotli middleware for the optional hosted Express server.
 * It buffers only ordinary end()-based responses and leaves streaming responses
 * untouched. No third-party dependency and no effect on the embedded phone API.
 */
export function createBrotliCompression({ minBytes = MIN_BYTES, compress = brotliCompressSync } = {}) {
  if (!Number.isSafeInteger(minBytes) || minBytes < 0 || minBytes > 1024 * 1024) {
    throw new TypeError('minBytes must be an integer from 0 to 1048576');
  }
  if (typeof compress !== 'function') throw new TypeError('compress must be a function');

  return function brotliCompression(req, res, next) {
    if (!acceptsBrotli(req.headers?.['accept-encoding'])) return next();

    const originalEnd = res.end;
    res.end = function (chunk, encoding, callback) {
      res.end = originalEnd;
      const body = chunk === undefined || chunk === null
        ? Buffer.alloc(0)
        : Buffer.isBuffer(chunk)
          ? chunk
          : typeof chunk === 'string'
            ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8')
            : null;

      const type = String(res.getHeader('content-type') || '');
      const status = res.statusCode;
      const eligible = body && body.length >= minBytes &&
        COMPRESSIBLE.test(type) &&
        !res.hasHeader('content-encoding') &&
        !res.hasHeader('content-range') &&
        status !== 204 && status !== 304 &&
        req.method !== 'HEAD';

      if (eligible) {
        try {
          const compressed = compress(body);
          if (compressed.length < body.length) {
            res.setHeader('Content-Encoding', 'br');
            res.setHeader('Content-Length', String(compressed.length));
            const vary = String(res.getHeader('Vary') || '');
            if (!vary.split(',').map(x => x.trim().toLowerCase()).includes('accept-encoding')) {
              res.setHeader('Vary', vary ? vary + ', Accept-Encoding' : 'Accept-Encoding');
            }
            return originalEnd.call(this, compressed, callback);
          }
        } catch {
          // Compression is an optimisation. Preserve the original response on failure.
        }
      }

      return originalEnd.call(this, chunk, encoding, callback);
    };
    next();
  };
}

export { acceptsBrotli };
