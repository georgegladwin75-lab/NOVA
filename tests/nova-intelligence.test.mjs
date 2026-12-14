import assert from 'node:assert/strict';
import {
  NOVA_INTELLIGENCE_VERSION,
  selectNOVAIntelligenceProfile,
  getNOVAIntelligenceCapabilities
} from '../server/nova-intelligence.js';

assert.equal(NOVA_INTELLIGENCE_VERSION, '0.2.0');

const defaultRoute = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Hello' }],
  env: {}
});
assert.equal(defaultRoute.preferredModel, 'groq:openai/gpt-oss-120b');
assert.equal(defaultRoute.registrySelected, false);

const env = { NOVA_LOCAL_MODEL: 'qwen2.5:7b-instruct', NOVA_DEFAULT_PROVIDER: 'ollama' };
assert.equal(selectNOVAIntelligenceProfile({ messages: [{ role: 'user', content: 'Hello' }], env }).profile, 'general');
assert.equal(selectNOVAIntelligenceProfile({ messages: [{ role: 'user', content: 'Help me debug this TypeScript build error' }], env }).profile, 'coding');
assert.equal(selectNOVAIntelligenceProfile({ messages: [{ role: 'user', content: 'Research current information and verify sources' }], env }).profile, 'research');
assert.equal(selectNOVAIntelligenceProfile({ messages: [{ role: 'user', content: 'Design a multi-step architecture plan' }], env }).profile, 'reasoning');
assert.equal(selectNOVAIntelligenceProfile({ messages: [{ role: 'user', content: [{ type: 'text', text: 'What is in this picture?' }, { type: 'image_url' }] }], hasImage: true, env }).profile, 'vision');

const routed = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Please debug my code' }],
  env: { ...env, NOVA_MODEL_CODING: 'ollama:qwen-coder:7b' }
});
assert.equal(routed.preferredModel, 'ollama:qwen-coder:7b');
assert.equal(routed.configuredOverride, true);
assert.equal(getNOVAIntelligenceCapabilities().length, 5);
const registryModels = [
  {
    provider: 'ollama',
    model: 'tool-ready:7b',
    evaluatedAt: '2026-12-04T01:00:00.000Z',
    capabilities: { toolCalling: true, structuredJson: false, vision: false }
  },
  {
    provider: 'ollama',
    model: 'json-ready:7b',
    evaluatedAt: '2026-12-04T02:00:00.000Z',
    capabilities: { toolCalling: false, structuredJson: true, vision: false }
  }
];
const cloudDefaultWithLegacyRegistry = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Research this and verify sources' }],
  env: {},
  registryModels
});
assert.equal(cloudDefaultWithLegacyRegistry.preferredModel, 'groq:openai/gpt-oss-120b');
assert.equal(cloudDefaultWithLegacyRegistry.registrySelected, false);

const researchRoute = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Research this and verify sources' }],
  env,
  registryModels
});
assert.equal(researchRoute.preferredModel, 'ollama:tool-ready:7b');
assert.equal(researchRoute.registrySelected, true);
const reasoningRoute = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Create a multi-step architecture plan' }],
  env,
  registryModels
});
assert.equal(reasoningRoute.preferredModel, 'ollama:json-ready:7b');
const explicitWins = selectNOVAIntelligenceProfile({
  messages: [{ role: 'user', content: 'Research this and verify sources' }],
  env: { ...env, NOVA_MODEL_RESEARCH: 'ollama:manual-choice:7b' },
  registryModels
});
assert.equal(explicitWins.preferredModel, 'ollama:manual-choice:7b');
assert.equal(explicitWins.registrySelected, false);


console.log('NOVA intelligence routing tests passed.');
