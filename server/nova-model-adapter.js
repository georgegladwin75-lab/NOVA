/**
 * NOVA Provider-Neutral Model Adapter.
 *
 * Normalizes the transport boundary for OpenAI-compatible chat-completion
 * providers. It does not claim that a configured model has a capability;
 * model/runtime capabilities must be probed and evaluated separately.
 */

export const NOVA_MODEL_ADAPTER_VERSION = '0.1.0';

const PROVIDERS = Object.freeze({
  ollama: {
    protocol: 'openai-chat-completions',
    auth: 'optional-bearer',
    toolCalling: 'runtime-dependent',
    vision: 'model-dependent',
    streaming: false
  },
  groq: {
    protocol: 'openai-chat-completions',
    auth: 'required-bearer',
    toolCalling: 'runtime-dependent',
    vision: 'model-dependent',
    streaming: false
  },
  gemini: {
    protocol: 'openai-chat-completions',
    auth: 'required-bearer',
    toolCalling: 'runtime-dependent',
    vision: 'model-dependent',
    streaming: false
  },
  cloudflare: {
    protocol: 'openai-chat-completions',
    auth: 'required-bearer',
    toolCalling: 'runtime-dependent',
    vision: 'not-enabled-by-adapter',
    streaming: false
  },
  openrouter: {
    protocol: 'openai-chat-completions',
    auth: 'required-bearer',
    toolCalling: 'runtime-dependent',
    vision: 'model-dependent',
    streaming: false
  }
});

export function getNOVAProviderCapabilities() {
  return Object.entries(PROVIDERS).map(([provider, item]) => ({
    provider,
    ...item,
    configured: false,
    runtimeVerified: false
  }));
}

export function prepareNOVAProviderMessages(provider, messages) {
  return messages.map(message => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return message;
    const copy = { ...message };

    if (copy.content === null || copy.content === undefined) copy.content = '';

    if (Array.isArray(copy.tool_calls)) {
      copy.tool_calls = copy.tool_calls.map(tc => {
        const call = { ...tc };
        if (provider !== 'gemini') {
          delete call.extra_content;
          delete call.reasoning_details;
        }
        if (call.function && typeof call.function === 'object') {
          call.function = { ...call.function };
          if (typeof call.function.arguments !== 'string') {
            call.function.arguments = JSON.stringify(call.function.arguments ?? {});
          }
        }
        return call;
      });
    }

    if (provider !== 'gemini') {
      delete copy.reasoning_details;
      delete copy.extra_content;
    }
    return copy;
  });
}

/**
 * Executes one non-streaming OpenAI-compatible chat completion request.
 * fetchImpl is injectable for deterministic unit tests.
 */
export async function requestNOVAChatCompletion({
  provider,
  config,
  messages,
  tools = null,
  maxTokens = 1200,
  fetchImpl = globalThis.fetch,
  timeoutMs = 40000,
  signal
} = {}) {
  if (!PROVIDERS[provider]) throw new Error('Unsupported NOVA model provider');
  if (!config || typeof config.url !== 'string' || typeof config.model !== 'string') {
    throw new TypeError('A valid provider URL and model are required');
  }
  if (typeof fetchImpl !== 'function') throw new TypeError('Fetch implementation is unavailable');

  const endpoint = new URL(config.url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password) {
    throw new Error('Invalid model provider endpoint');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (config.key) headers.Authorization = `Bearer ${config.key}`;

  if (provider === 'openrouter') {
    headers['HTTP-Referer'] = 'https://nova-assistant.app';
    headers['X-OpenRouter-Title'] = 'NOVA Assistant';
  }

  const body = {
    model: config.model,
    messages: prepareNOVAProviderMessages(provider, messages),
    temperature: 0.5,
    max_tokens: maxTokens,
    ...(tools?.length ? { tools, tool_choice: 'auto' } : {})
  };

  if (signal?.aborted) {
    throw signal.reason || new DOMException('The operation was aborted', 'AbortError');
  }
  const timeoutSignal = typeof globalThis.AbortSignal?.timeout === 'function'
    ? globalThis.AbortSignal.timeout(timeoutMs)
    : undefined;
  const requestSignal = signal && timeoutSignal && typeof globalThis.AbortSignal?.any === 'function'
    ? globalThis.AbortSignal.any([signal, timeoutSignal])
    : signal || timeoutSignal;
  const response = await fetchImpl(config.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    ...(requestSignal ? { signal: requestSignal } : {})
  });

  const raw = await response.text();
  let data = {};
  try { data = JSON.parse(raw); } catch {}

  return {
    ok: response.ok,
    status: response.status,
    data,
    raw: raw.slice(0, 2500)
  };
}
