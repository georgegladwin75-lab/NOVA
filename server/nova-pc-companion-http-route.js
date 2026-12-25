/**
 * Signed HTTP adapter for the outbound PC Companion polling protocol.
 * The router is mounted before the phone-token middleware; every request is
 * independently authenticated by the HMAC transport boundary.
 */
export function createNOVAPCCompanionHttpRouter(express, { transport } = {}) {
  if (!transport || typeof transport.poll !== 'function' || typeof transport.complete !== 'function') {
    throw new TypeError('Authenticated PC Companion transport is required');
  }
  const router = express.Router();
  const signedRequest = req => ({
    token: req.get('x-nova-pc-token'),
    timestamp: Number(req.get('x-nova-pc-timestamp')),
    nonce: req.get('x-nova-pc-nonce'),
    signature: req.get('x-nova-pc-signature'),
    method: req.method,
    path: String(req.originalUrl || req.path).split('?')[0],
    body: typeof req.rawBody === 'string' ? req.rawBody : ''
  });
  const send = (res, result) => res.status(result.status).json(result.body);

  router.post('/poll', async (req, res) => {
    try {
      return send(res, await transport.poll({
        signedRequest: signedRequest(req),
        body: req.body
      }));
    } catch {
      return res.status(503).json({ error: 'pc_companion_temporarily_unavailable' });
    }
  });

  router.post('/jobs/:id/complete', async (req, res) => {
    try {
      const keys = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? Object.keys(req.body) : [];
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
          keys.length !== 1 || keys[0] !== 'result') {
        return res.status(400).json({ error: 'invalid_completion_body' });
      }
      return send(res, await transport.complete({
        signedRequest: signedRequest(req),
        jobId: req.params.id,
        result: req.body.result
      }));
    } catch {
      return res.status(503).json({ error: 'pc_companion_temporarily_unavailable' });
    }
  });

  return router;
}
