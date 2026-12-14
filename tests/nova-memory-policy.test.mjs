import assert from 'node:assert/strict';
import {
  canProcessMemoryExtraction,
  containsSensitiveMemoryData,
  memoryCloudConsentRequired
} from '../server/nova-memory-policy.js';

assert.equal(canProcessMemoryExtraction({ provider: 'ollama', endpoint: 'http://127.0.0.1:11434/v1/chat/completions', cloudConsent: false }), true);
assert.equal(canProcessMemoryExtraction({ provider: 'ollama', endpoint: 'http://localhost:11434/v1/chat/completions', cloudConsent: false }), true);
assert.equal(canProcessMemoryExtraction({ provider: 'ollama', endpoint: 'http://192.168.1.20:11434/v1/chat/completions', cloudConsent: false }), false);
assert.equal(canProcessMemoryExtraction({ provider: 'ollama', endpoint: 'https://hosted.example/v1/chat/completions', cloudConsent: true }), true);
assert.equal(canProcessMemoryExtraction({ provider: 'groq', cloudConsent: false }), false);
assert.equal(canProcessMemoryExtraction({ provider: 'groq', cloudConsent: true }), true);
for (const provider of ['gemini', 'openrouter', 'cloudflare']) {
  assert.equal(canProcessMemoryExtraction({ provider, cloudConsent: false }), false);
  assert.equal(canProcessMemoryExtraction({ provider, cloudConsent: true }), true);
  assert.equal(memoryCloudConsentRequired(provider), true);
}
assert.equal(canProcessMemoryExtraction({ provider: 'unknown', cloudConsent: true }), false);
assert.equal(memoryCloudConsentRequired('groq'), true);
assert.equal(memoryCloudConsentRequired('ollama', 'http://127.0.0.1:11434'), false);
assert.equal(memoryCloudConsentRequired('ollama', 'https://hosted.example'), true);
assert.equal(memoryCloudConsentRequired('ollama', 'not-a-url'), true);

for (const value of [
  'My password is abc123',
  'Contact me at person@example.com',
  'Call me at +1 (555) 123-4567',
  'My identifier is 123456789012',
  'My medical appointment is tomorrow',
  'My home address is 12 Example Street'
]) {
  assert.equal(containsSensitiveMemoryData(value), true, value);
}
for (const value of [
  'NOVA is my ongoing personal assistant project',
  'I prefer concise explanations',
  'Use TypeScript for the application'
]) {
  assert.equal(containsSensitiveMemoryData(value), false, value);
}
assert.equal(containsSensitiveMemoryData(null), true);
console.log('NOVA memory privacy policy tests passed.');
