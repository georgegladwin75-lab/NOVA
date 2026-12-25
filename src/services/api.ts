import { handleLocalRequest } from '../core/localApi'

const DEFAULT_TIMEOUT_MS = 60000

/** Phone-only API facade: unknown routes return 501; no remote server fallback exists. */
export async function apiFetch(path: string, options: RequestInit = {}, _timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const endpoint = path.startsWith('/') ? path : `/${path}`
  const local = await handleLocalRequest(endpoint, options)
  if (local) return local
  return new Response(JSON.stringify({
    error: 'This feature is not available in the phone-only NOVA build yet.',
    code: 'FEATURE_NOT_AVAILABLE_IN_PHONE_BUILD',
    path: endpoint,
  }), { status: 501, headers: { 'Content-Type': 'application/json' } })
}
