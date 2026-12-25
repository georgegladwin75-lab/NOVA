/**
 * Bind the authenticated transport identity to the discovery-job store.
 * No caller-supplied device ID is trusted: the transport supplies the ID only
 * after HMAC verification against a live durable credential.
 */
export function createNOVAPCDiscoveryTransportHandlers({ jobStore } = {}) {
  if (!jobStore || typeof jobStore.listApprovedForPC !== 'function' ||
      typeof jobStore.complete !== 'function') {
    throw new TypeError('A PC-bound discovery job store is required');
  }

  return Object.freeze({
    claimJobs({ deviceId, limit }) {
      return jobStore.listApprovedForPC(deviceId, limit);
    },
    submitResult({ deviceId, jobId, result }) {
      return jobStore.complete(jobId, { kind: 'pc-local-user', id: deviceId }, result);
    }
  });
}
