// Task polling survives brief network loss: a failed poll is retried instead of
// ending the request, because the agent task keeps running on the server.

/** Extra attempts allowed after a transient poll failure. */
export const MAX_POLL_RETRIES = 10

/** 1s, 2s, 4s, 8s, then capped at 15s between attempts. */
export function pollRetryDelay(failure: number): number {
  const attempt = Number.isFinite(failure) && failure > 0 ? Math.floor(failure) : 1
  return Math.min(15000, 1000 * 2 ** (attempt - 1))
}

/** Server/transport statuses that are worth retrying; client errors are not. */
export function isRetryablePollStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}
