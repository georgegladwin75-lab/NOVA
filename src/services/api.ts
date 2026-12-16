import { handleLocalRequest } from '../core/localApi'

const DEFAULT_TIMEOUT_MS = 60000

/** Phone-only API facade: unknown routes return 501; no remote server fallback exists. */
export async function apiFetch(path: string, options: RequestInit = {}, _timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const endpoint = path.startsWith('/') ? path : `/${path}`
  return handleLocalRequest(endpoint, options)
}
