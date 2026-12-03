import assert from 'node:assert/strict';
import {
  NOVA_INTELLIGENCE_VERSION,
  selectNOVAIntelligenceProfile,
  getNOVAIntelligenceCapabilities
} from '../server/nova-intelligence.js';

assert.equal(NOVA_INTELLIGENCE_VERSION, '0.1.0');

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

console.log('NOVA intelligence routing tests passed.');
