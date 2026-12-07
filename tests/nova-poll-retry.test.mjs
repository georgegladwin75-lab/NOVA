import assert from 'node:assert/strict'
import {
  MAX_POLL_RETRIES,
  isRetryablePollStatus,
  pollRetryDelay,
} from '../src/services/pollRetry.ts'

// Backoff doubles from one second and is capped so a long outage never waits forever.
assert.deepEqual(
  [1, 2, 3, 4, 5].map(pollRetryDelay),
  [1000, 2000, 4000, 8000, 15000],
  'retry delays must grow and then stay capped'
)
assert.equal(pollRetryDelay(9), 15000, 'the cap must hold for later failures')
assert.equal(pollRetryDelay(0), 1000, 'a missing failure count must still wait a second')
assert.ok(MAX_POLL_RETRIES >= 3, 'a short outage must be tolerated')

// Temporary transport and server problems are retried; client errors are not.
for (const status of [408, 425, 429, 500, 502, 503, 504]) {
  assert.equal(isRetryablePollStatus(status), true, `${status} must be retried`)
}
for (const status of [200, 400, 401, 403, 404, 422]) {
  assert.equal(isRetryablePollStatus(status), false, `${status} must not be retried`)
}

console.log('NOVA poll retry tests passed.')
