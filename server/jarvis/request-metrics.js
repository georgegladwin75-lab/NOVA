// Bounded in-memory HTTP latency metrics for the optional hosted NOVA server.
// Records route templates only: never query strings, request bodies, tokens, or client IPs.
export function createRequestMetrics({ capacity = 1000, now = () => Number(process.hrtime.bigint()) / 1e6 } = {}) {
  const samples = [];
  let next = 0;
  let total = 0;
  let errors = 0;

  function record({ method, route, status, durationMs }) {
    const sample = {
      method: String(method || 'UNKNOWN').slice(0, 12),
      route: String(route || 'unmatched').slice(0, 120),
      status: Number.isInteger(status) ? status : 500,
      durationMs: Math.max(0, Number(durationMs) || 0),
    };
    if (samples.length < capacity) samples.push(sample);
    else { samples[next] = sample; next = (next + 1) % capacity; }
    total += 1;
    if (sample.status >= 500) errors += 1;
    return sample;
  }

  function snapshot() {
    const ordered = samples.length < capacity || next === 0
      ? samples.slice()
      : samples.slice(next).concat(samples.slice(0, next));
    const durations = ordered.map(x => x.durationMs).sort((a, b) => a - b);
    const percentile = p => durations.length ? durations[Math.min(durations.length - 1, Math.ceil(p * durations.length) - 1)] : 0;
    return {
      windowSize: ordered.length,
      capacity,
      totalRequests: total,
      serverErrors: errors,
      p50Ms: percentile(0.50),
      p95Ms: percentile(0.95),
      p99Ms: percentile(0.99),
    };
  }

  function middleware(req, res, nextMiddleware) {
    const started = now();
    res.once('finish', () => {
      // Unknown routes use a constant label; never retain raw paths or IDs.
      const route = req.route?.path
        ? (req.baseUrl || '') + req.route.path
        : 'unmatched';
      const durationMs = Math.max(0, now() - started);
      const sample = record({ method: req.method, route, status: res.statusCode, durationMs });
      // Emit compact structured logs for server failures and slow requests only.
      if (sample.status >= 500 || durationMs >= 1000) {
        process.stdout.write(JSON.stringify({ event: 'http_request', ...sample }) + '\n');
      }
    });
    nextMiddleware();
  }

  return { record, snapshot, middleware };
}
