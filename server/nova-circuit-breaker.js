// Process-local circuit breaker for hosted NOVA provider calls.
// It prevents repeated calls to a failing provider while preserving configured fallback order.
export function createNOVACircuitBreaker({
  failureThreshold = 3,
  resetAfterMs = 30000,
  now = () => Date.now()
} = {}) {
  if (!Number.isSafeInteger(failureThreshold) || failureThreshold < 1 || failureThreshold > 20) {
    throw new TypeError('failureThreshold must be an integer from 1 to 20');
  }
  if (!Number.isFinite(resetAfterMs) || resetAfterMs < 1000 || resetAfterMs > 3600000) {
    throw new TypeError('resetAfterMs must be between 1000 and 3600000 milliseconds');
  }
  const states = new Map();

  function stateFor(key) {
    if (typeof key !== 'string' || !key || key.length > 80) {
      throw new TypeError('A valid provider key is required');
    }
    let state = states.get(key);
    if (!state) {
      state = { failures: 0, openedAt: 0, successes: 0 };
      states.set(key, state);
    }
    return state;
  }

  return {
    canRequest(key) {
      const state = stateFor(key);
      if (!state.openedAt) return true;
      if (now() - state.openedAt >= resetAfterMs) {
        state.openedAt = 0;
        state.failures = 0;
        return true;
      }
      return false;
    },
    recordSuccess(key) {
      const state = stateFor(key);
      state.failures = 0;
      state.openedAt = 0;
      state.successes += 1;
    },
    recordFailure(key) {
      const state = stateFor(key);
      state.failures += 1;
      if (state.failures >= failureThreshold && !state.openedAt) state.openedAt = now();
    },
    snapshot(key) {
      const state = stateFor(key);
      return {
        failures: state.failures,
        open: Boolean(state.openedAt && now() - state.openedAt < resetAfterMs),
        successes: state.successes
      };
    }
  };
}

export const novaProviderCircuitBreaker = createNOVACircuitBreaker();
