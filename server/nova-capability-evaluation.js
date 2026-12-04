/**
 * NOVA Model Capability Evaluation — harmless, bounded inference probes.
 * A passing probe is evidence for this exact model/runtime configuration only.
 */
import { requestNOVAChatCompletion } from './nova-model-adapter.js';

export const NOVA_CAPABILITY_EVALUATION_VERSION = '0.1.0';

function parseAssistantMessage(result) {
  if (!result?.ok) return null;
  return result.data?.choices?.[0]?.message || null;
}

export async function evaluateNOVAModelCapabilities({
  config,
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
  onProbeError = null
} = {}) {
  if (!config || typeof config.url !== 'string' || typeof config.model !== 'string' ||
      !config.url || !config.model) {
    throw new TypeError('A configured model URL and name are required');
  }
  const endpoint = new URL(config.url);
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.hash) {
    throw new Error('Invalid model provider endpoint');
  }

  const timestamp = new Date().toISOString();
  const result = {
    version: NOVA_CAPABILITY_EVALUATION_VERSION,
    provider: 'ollama',
    model: config.model,
    evaluatedAt: timestamp,
    probes: {
      toolCalling: { status: 'not_tested' },
      structuredJson: { status: 'not_tested' },
      vision: { status: 'not_tested', reason: 'No controlled image probe is configured.' },
      contextLength: { status: 'not_tested', reason: 'No context-window stress test was run.' }
    }
  };

  const tool = [{
    type: 'function',
    function: {
      name: 'nova_capability_probe',
      description: 'Return the fixed probe value. This function is a test stub and has no external effects.',
      parameters: {
        type: 'object',
        properties: { value: { type: 'string', enum: ['NOVA_PROBE_OK'] } },
        required: ['value'],
        additionalProperties: false
      }
    }
  }];

  try {
    const response = await requestNOVAChatCompletion({
      provider: 'ollama',
      config,
      messages: [{
        role: 'user',
        content: 'Call nova_capability_probe exactly once with value NOVA_PROBE_OK. Do not answer in prose.'
      }],
      tools: tool,
      maxTokens: 128,
      fetchImpl,
      timeoutMs
    });
    const message = parseAssistantMessage(response);
    const call = message?.tool_calls?.find(item => item?.function?.name === 'nova_capability_probe');
    let args = null;
    try {
      args = typeof call?.function?.arguments === 'string'
        ? JSON.parse(call.function.arguments)
        : call?.function?.arguments;
    } catch {}
    const passed = response.ok && args?.value === 'NOVA_PROBE_OK';
    result.probes.toolCalling = {
      status: passed ? 'passed_once' : 'not_demonstrated',
      ...(response.ok ? {} : { httpStatus: response.status })
    };
  } catch (error) {
    if (typeof onProbeError === 'function') onProbeError({ probe: 'toolCalling', error });
    result.probes.toolCalling = { status: 'probe_error' };
  }

  try {
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(config.key ? { Authorization: 'Bearer ' + config.key } : {})
      },
      body: JSON.stringify({
        model: config.model,
        messages: [{
          role: 'user',
          content: 'Return a JSON object with exactly one property: status, whose value is NOVA_PROBE_OK.'
        }],
        response_format: { type: 'json_object' },
        temperature: 0,
        max_tokens: 96
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    let payload = {};
    try { payload = await response.json(); } catch {}
    const content = payload?.choices?.[0]?.message?.content;
    let parsed = null;
    try { parsed = JSON.parse(content); } catch {}
    const passed = response.ok && parsed?.status === 'NOVA_PROBE_OK' &&
      Object.keys(parsed).length === 1;
    result.probes.structuredJson = {
      status: passed ? 'passed_once' : 'not_demonstrated',
      ...(response.ok ? {} : { httpStatus: response.status })
    };
  } catch (error) {
    if (typeof onProbeError === 'function') onProbeError({ probe: 'structuredJson', error });
    result.probes.structuredJson = { status: 'probe_error' };
  }

  return result;
}
