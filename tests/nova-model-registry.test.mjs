import assert from 'node:assert/strict';
import {
  NOVA_MODEL_REGISTRY_VERSION,
  registerNOVAModelEvaluation,
  listNOVAModelRegistry,
  selectNOVAModelFromRegistry
} from '../server/nova-model-registry.js';

assert.equal(NOVA_MODEL_REGISTRY_VERSION, '0.1.0');
const registered = registerNOVAModelEvaluation({
  provider: 'ollama',
  model: 'model-tools',
  evaluatedAt: '2026-12-04T00:00:00.000Z',
  probes: {
    toolCalling: { status: 'passed_once' },
    structuredJson: { status: 'not_demonstrated' }
  }
});
assert.equal(registered.capabilities.toolCalling, true);
assert.equal(registered.capabilities.structuredJson, false);
assert.equal(selectNOVAModelFromRegistry('research'), 'ollama:model-tools');
assert.equal(selectNOVAModelFromRegistry('reasoning'), null);
assert.equal(selectNOVAModelFromRegistry('vision'), null);
assert.equal(selectNOVAModelFromRegistry('coding'), null);
assert.equal(listNOVAModelRegistry().length, 1);
assert.throws(() => registerNOVAModelEvaluation({
  provider: 'groq', model: 'not-local', probes: {}
}), /Invalid evaluated model/);
console.log('NOVA model registry tests passed.');
