import assert from 'node:assert/strict';
import {
  NOVA_MODEL_ADAPTER_VERSION,
  getNOVAProviderCapabilities,
  prepareNOVAProviderMessages,
  requestNOVAChatCompletion
} from '../server/nova-model-adapter.js';

assert.equal(NOVA_MODEL_ADAPTER_VERSION, '0.1.0');
const capabilities = getNOVAProviderCapabilities();
assert.ok(capabilities.some(item => item.provider === 'ollama'));
assert.ok(capabilities.every(item => item.runtimeVerified === false));

const messages = [{
  role: 'assistant',
  content: null,
  reasoning_details: { hidden: true },
  tool_calls: [{
    id: 'call-1',
    extra_content: { hidden: true },
    function: { name: 'web_search', arguments: { query: 'hello' } }
  }]
}];
const normalized = prepareNOVAProviderMessages('ollama', messages);
assert.equal(normalized[0].content, '');
assert.equal(normalized[0].reasoning_details, undefined);
assert.equal(normalized[0].tool_calls[0].extra_content, undefined);
assert.equal(normalized[0].tool_calls[0].function.arguments, '{"query":"hello"}');
assert.equal(messages[0].content, null, 'normalization must not mutate source messages');

const gemini = prepareNOVAProviderMessages('gemini', messages);
assert.deepEqual(gemini[0].reasoning_details, { hidden: true });
assert.deepEqual(gemini[0].tool_calls[0].extra_content, { hidden: true });

let captured;
const fakeFetch = async (url, options) => {
  captured = { url, options, body: JSON.parse(options.body) };
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ model: 'demo-model', choices: [{ message: { content: 'hello' } }] })
  };
};

const result = await requestNOVAChatCompletion({
  provider: 'ollama',
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
  messages: [{ role: 'user', content: 'hello' }],
  tools: [{ type: 'function', function: { name: 'web_search', parameters: { type: 'object' } } }],
  fetchImpl: fakeFetch
});
assert.equal(result.ok, true);
assert.equal(result.data.model, 'demo-model');
assert.equal(captured.options.headers.Authorization, undefined, 'local Ollama must not require a bearer token');
assert.equal(captured.body.tool_choice, 'auto');
assert.equal(captured.body.stream, undefined, 'non-streaming calls must not request a stream');

const controller = new AbortController();
await requestNOVAChatCompletion({
  provider: 'ollama',
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
  messages: [{ role: 'user', content: 'cancel me' }],
  signal: controller.signal,
  fetchImpl: fakeFetch
});
assert.ok(captured.options.signal, 'caller cancellation signal must reach fetch');
controller.abort();
assert.equal(captured.options.signal.aborted, true, 'aborting the caller signal must abort fetch');

const aborted = new AbortController();
aborted.abort();
let abortedFetchCalled = false;
await assert.rejects(
  () => requestNOVAChatCompletion({
    provider: 'ollama',
    config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
    messages: [],
    signal: aborted.signal,
    fetchImpl: async () => { abortedFetchCalled = true; throw new Error('must not fetch'); }
  }),
  error => error.name === 'AbortError'
);
assert.equal(abortedFetchCalled, false, 'pre-aborted requests must not reach the provider');

await requestNOVAChatCompletion({
  provider: 'openrouter',
  config: { url: 'https://openrouter.ai/api/v1/chat/completions', model: 'example:free', key: 'test-key' },
  messages: [{ role: 'user', content: 'hello' }],
  fetchImpl: fakeFetch
});
assert.equal(captured.options.headers.Authorization, 'Bearer test-key');
assert.equal(captured.options.headers['X-OpenRouter-Title'], 'NOVA Assistant');

await assert.rejects(
  () => requestNOVAChatCompletion({ provider: 'unknown', config: {}, messages: [], fetchImpl: fakeFetch }),
  /Unsupported/
);
await assert.rejects(
  () => requestNOVAChatCompletion({
    provider: 'ollama',
    config: { url: 'file:///etc/passwd', model: 'bad' },
    messages: [],
    fetchImpl: fakeFetch
  }),
  /Invalid model provider endpoint/
);

const sseChunks = [
  'data: {"model":"stream-model","choices":[{"delta":{"content":"Hel"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"lo"}}]}\n\n',
  'data: [DONE]\n\n'
];
const streamedTokens = [];
const streamFetch = async (url, options) => {
  assert.equal(JSON.parse(options.body).stream, true, 'streaming calls must set stream: true');
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: { get: name => (String(name).toLowerCase() === 'content-type' ? 'text/event-stream' : null) },
    body: new ReadableStream({
      start(controller) {
        for (const chunk of sseChunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      }
    }),
    text: async () => ''
  };
};

const streamed = await requestNOVAChatCompletion({
  provider: 'ollama',
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
  messages: [{ role: 'user', content: 'hello' }],
  fetchImpl: streamFetch,
  onToken: token => streamedTokens.push(token)
});
assert.equal(streamed.ok, true);
assert.equal(streamed.data.model, 'stream-model');
assert.equal(streamed.data.choices[0].message.content, 'Hello', 'streamed deltas must assemble the final message');
assert.deepEqual(streamedTokens, ['Hel', 'lo'], 'each content delta must be forwarded live');

const toolChunks = [
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call-1","type":"function","function":{"name":"web_search","arguments":"{\\"que"}}]}}]}\n\n',
  'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ry\\":\\"x\\"}"}}]}}]}\n\n',
  'data: [DONE]\n\n'
];
const toolStreamTokens = [];
const toolStream = await requestNOVAChatCompletion({
  provider: 'ollama',
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
  messages: [{ role: 'user', content: 'search' }],
  fetchImpl: async () => {
    const encoder = new TextEncoder();
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: new ReadableStream({
        start(controller) {
          for (const chunk of toolChunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        }
      }),
      text: async () => ''
    };
  },
  onToken: token => toolStreamTokens.push(token)
});
assert.equal(toolStream.data.choices[0].message.tool_calls[0].function.name, 'web_search');
assert.equal(toolStream.data.choices[0].message.tool_calls[0].function.arguments, '{"query":"x"}', 'streamed tool arguments must be reassembled');
assert.deepEqual(toolStreamTokens, [], 'tool-call deltas must not be shown as answer text');


const excessiveToolCalls = Array.from({ length: 12 }, (_, index) => ({
  index,
  id: `call-${index}`,
  type: 'function',
  function: { name: 'web_search', arguments: '{"query":"bounded"}' }
}));
const excessiveToolStream = await requestNOVAChatCompletion({
  provider: 'ollama',
  config: { url: 'http://127.0.0.1:11434/v1/chat/completions', model: 'demo-model', key: '' },
  messages: [{ role: 'user', content: 'bounded tools' }],
  fetchImpl: async () => {
    const encoder = new TextEncoder();
    return {
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: excessiveToolCalls } }] })}\\n\\n`));
          controller.enqueue(encoder.encode('data: [DONE]\\n\\n'));
          controller.close();
        }
      }),
      text: async () => ''
    };
  },
  onToken: () => {}
});
assert.equal(excessiveToolStream.data.choices[0].message.tool_calls.length, 8,
  'provider streams must not exceed NOVA execution plan tool-step limit');

console.log('NOVA model adapter tests passed.');
