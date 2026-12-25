/**
 * Transport boundary for the PC Companion's outbound HTTPS polling client.
 * HTTP adapters pass the signed request and parsed body here. Job operations
 * are injected so this module cannot silently bypass the durable job store.
 */
export function createNOVAPCCompanionTransport({ authRuntime, claimJobs, submitResult, maxBatch = 5 } = {}) {
  if (!authRuntime || typeof authRuntime.verify !== 'function' ||
      typeof claimJobs !== 'function' || typeof submitResult !== 'function' ||
      !Number.isSafeInteger(maxBatch) || maxBatch < 1 || maxBatch > 20) {
    throw new TypeError('Invalid PC Companion transport configuration');
  }

  return Object.freeze({
    async poll({ signedRequest, body } = {}) {
      const verified = await authRuntime.verify(signedRequest);
      if (!verified.ok) {
        return { status: verified.status, body: { error: verified.reason } };
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          Object.keys(body).some(key => key !== 'limit') ||
          (body.limit !== undefined && (!Number.isSafeInteger(body.limit) || body.limit < 1 || body.limit > maxBatch))) {
        return { status: 400, body: { error: 'invalid_poll_body' } };
      }
      const jobs = await claimJobs({ deviceId: verified.deviceId, limit: body.limit ?? maxBatch });
      if (!Array.isArray(jobs) || jobs.length > (body.limit ?? maxBatch)) {
        throw new Error('PC Companion job provider returned an invalid batch');
      }
      return { status: 200, body: { jobs } };
    },

    async complete({ signedRequest, jobId, result } = {}) {
      const verified = await authRuntime.verify(signedRequest);
      if (!verified.ok) {
        return { status: verified.status, body: { error: verified.reason } };
      }
      if (typeof jobId !== 'string' || jobId.length < 8 || jobId.length > 128) {
        return { status: 400, body: { error: 'invalid_job_id' } };
      }
      const completion = await submitResult({
        deviceId: verified.deviceId,
        credentialId: verified.credentialId,
        jobId,
        result
      });
      return { status: 200, body: { completion } };
    }
  });
}
