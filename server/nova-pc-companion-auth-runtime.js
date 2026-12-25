import { createNOVAPCCompanionCredentialRegistry } from './nova-pc-companion-credentials.js';
import { createNOVAPCCompanionRequestVerifier } from './nova-pc-companion-request-auth.js';

/**
 * Compose durable credential lookup with signed-request verification.
 * This factory deliberately does not expose an HTTP route or manufacture a
 * pc-local-user identity. A trusted PC-local process must own credential
 * issuance/revocation and pass authenticated request fields to verify().
 */
export function createNOVAPCCompanionAuthRuntime({
  credentialRegistry = createNOVAPCCompanionCredentialRegistry(),
  now = () => Date.now(),
  ...verifierOptions
} = {}) {
  if (!credentialRegistry || typeof credentialRegistry.lookupByHash !== 'function') {
    throw new TypeError('A durable PC Companion credential registry is required');
  }

  const verifier = createNOVAPCCompanionRequestVerifier({
    ...verifierOptions,
    now,
    lookupCredential: tokenHash => credentialRegistry.lookupByHash(tokenHash)
  });

  return Object.freeze({
    verify: input => verifier.verify(input),
    pendingNonceCount: () => verifier.pendingNonceCount()
  });
}
