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

const STREAM_MAX_TEXT = 200000;
const STREAM_MAX_TOOL_ARGS = 200000;
const STREAM_MAX_TOOL_CALLS = 8;

/**
 * Parses an OpenAI-compatible SSE chat-completion stream, calling onToken for
 * each content delta and returning a normal non-streamed message shape.
 */
async function consumeNOVAEventStream(response, onToken) {
  let content = '';
  let model = '';
  let finishReason = null;
  const toolCalls = new Map();

  const handlePayload = payload => {
    if (!payload || payload === '[DONE]') return;
    let event;
    try { event = JSON.parse(payload); } catch { return; }
    if (typeof event.model === 'string' && event.model) model = event.model;
    const choice = event.choices?.[0];
    if (!choice) return;
    if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;

    const delta = choice.delta || {};
    if (typeof delta.content === 'string' && delta.content) {
      const remaining = STREAM_MAX_TEXT - content.length;
      if (remaining > 0) {
        const piece = delta.content.slice(0, remaining);
        content += piece;
        try { onToken(piece); } catch {}
      }
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const part of delta.tool_calls) {
        if (!part || typeof part !== 'object') continue;
        const index = Number.isInteger(part.index) ? part.index : 0;
        if (index < 0 || (!toolCalls.has(index) && toolCalls.size >= STREAM_MAX_TOOL_CALLS)) continue;
        const current = toolCalls.get(index) || {
          id: '', type: 'function', function: { name: '', arguments: '' }
        };
        if (typeof part.id === 'string' && part.id) current.id = part.id;
        if (typeof part.type === 'string' && part.type) current.type = part.type;
        if (part.function && typeof part.function === 'object') {
          if (typeof part.function.name === 'string' && part.function.name) {
            current.function.name += part.function.name;
          }
          if (typeof part.function.arguments === 'string') {
            const room = STREAM_MAX_TOOL_ARGS - current.function.arguments.length;
            if (room > 0) current.function.arguments += part.function.arguments.slice(0, room);
          }
        }
        toolCalls.set(index, current);
      }
    }
  };

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const drain = (final = false) => {
    let boundary;
    while ((boundary = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, boundary).replace(/\r$/, '');
      buffer = buffer.slice(boundary + 1);
      if (line.startsWith('data:')) handlePayload(line.slice(5).trim());
    }
    if (final) {
      const rest = buffer.replace(/\r$/, '');
      buffer = '';
      if (rest.startsWith('data:')) handlePayload(rest.slice(5).trim());
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    drain();
  }
  buffer += decoder.decode();
  drain(true);

  const message = { role: 'assistant', content };
  if (toolCalls.size) {
    message.tool_calls = [...toolCalls.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, call]) => call);
  }

  return {
    ok: true,
    status: 200,
    data: { model, choices: [{ message, finish_reason: finishReason }] },
    raw: ''
  };
}

/**
 * Executes one OpenAI-compatible chat completion request. When onToken is
 * supplied the request is streamed and each content delta is forwarded while
 * the final message is still returned in the normal non-streamed shape.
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
  signal,
  onToken = null
} = {}) {
  const streaming = typeof onToken === 'function';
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
    ...(streaming ? { stream: true } : {}),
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

  const isEventStream = streaming &&
    typeof response.headers?.get === 'function' &&
    String(response.headers.get('content-type') || '').includes('text/event-stream');

  if (response.ok && isEventStream && typeof response.body?.getReader === 'function') {
    try {
      return await consumeNOVAEventStream(response, onToken);
    } catch (error) {
      if (signal?.aborted) throw error;
      return { ok: false, status: 502, data: { error: { message: String(error?.message || error) } }, raw: '' };
    }
  }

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
