/**
 * NOVA Runtime Intelligence — conservative runtime discovery.
 * Model-list metadata proves availability only; it never proves model capabilities.
 */
export const NOVA_RUNTIME_VERSION = '0.1.0';

function validateEndpoint(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) ||
      url.username || url.password || url.hash) {
    throw new Error('Invalid local model endpoint configuration');
  }
  return url;
}

function extractModels(payload) {
  if (Array.isArray(payload?.models)) {
    return payload.models.map(item => ({
      id: String(item?.name || item?.model || ''),
      details: item?.details || null
    })).filter(item => item.id);
  }
  if (Array.isArray(payload?.data)) {
    return payload.data.map(item => ({
      id: String(item?.id || ''),
      details: null
    })).filter(item => item.id);
  }
  return null;
}

async function getJson(fetchImpl, url, headers, timeoutMs) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers,
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (response.status === 404 || response.status === 405) {
    return { unsupported: true, ok: false, status: response.status, payload: null };
  }
  if (!response.ok) return { unsupported: false, ok: false, status: response.status, payload: null };
  let payload = null;
  try { payload = await response.json(); } catch {}
  return { unsupported: false, ok: true, status: response.status, payload };
}

/**
 * Discovers installed Ollama models using /api/tags, then falls back to
 * OpenAI-compatible /v1/models. A successful but unrecognised response yields
 * modelsKnown=false and modelAvailable=null rather than a false negative.
 */
export async function probeNOVAOllamaRuntime({
  chatCompletionsUrl = 'http://127.0.0.1:11434/v1/chat/completions',
  configuredModel = '',
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('Fetch implementation is unavailable');
  const endpoint = validateEndpoint(chatCompletionsUrl);
  const nativeUrl = new URL('/api/tags', endpoint.origin);
  const compatibleUrl = new URL('/v1/models', endpoint.origin);
  const headers = {};
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey;

  let reachable = false;
  let lastStatus = null;
  let models = null;

  for (const url of [nativeUrl, compatibleUrl]) {
    let result;
    try {
      result = await getJson(fetchImpl, url, headers, timeoutMs);
    } catch {
      return {
        provider: 'ollama',
        local: true,
        reachable,
        configuredModel: configuredModel || null,
        modelAvailable: null,
        modelsKnown: false,
        availableModels: [],
        capabilities: { toolCalling: 'unknown', vision: 'unknown', contextLength: 'unknown' },
        ...(reachable ? { discovery: 'endpoint_reachable_model_list_unrecognised' } : { error: 'Cannot reach the configured local model endpoint.' })
      };
    }
    lastStatus = result.status;
    if (result.ok) {
      reachable = true;
      models = extractModels(result.payload);
      if (models !== null) break;
    } else if (!result.unsupported) {
      // Native endpoint may be unavailable on a compatible proxy; try fallback.
      continue;
    }
  }

  const modelIds = models?.map(item => item.id) || [];
  const modelAvailable = !configuredModel || models === null
    ? null
    : modelIds.includes(configuredModel);

  return {
    provider: 'ollama',
    local: true,
    reachable,
    configuredModel: configuredModel || null,
    modelAvailable,
    modelsKnown: models !== null,
    availableModels: modelIds.slice(0, 50),
    capabilities: { toolCalling: 'unknown', vision: 'unknown', contextLength: 'unknown' },
    ...(models === null && reachable ? { discovery: 'endpoint_reachable_model_list_unrecognised' } : {}),
    ...(lastStatus && !reachable ? { upstreamStatus: lastStatus } : {})
  };
}
