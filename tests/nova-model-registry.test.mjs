import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  NOVA_MODEL_REGISTRY_VERSION,
  registerNOVAModelEvaluation,
  listNOVAModelRegistry,
  selectNOVAModelFromRegistry,
  getNOVAModelFallbacks,
  persistNOVAModelRegistry,
  loadNOVAModelRegistry
} from '../server/nova-model-registry.js';

assert.equal(NOVA_MODEL_REGISTRY_VERSION, '0.2.0');
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nova-registry-'));
const file = path.join(dir, 'registry.json');
try {
  registerNOVAModelEvaluation({
    provider: 'ollama', model: 'model-tools',
    evaluatedAt: '2026-12-04T00:00:00.000Z',
    probes: { toolCalling: { status: 'passed_once' }, structuredJson: { status: 'not_demonstrated' } }
  });
  registerNOVAModelEvaluation({
    provider: 'ollama', model: 'model-json',
    evaluatedAt: '2026-12-04T01:00:00.000Z',
    probes: { toolCalling: { status: 'not_demonstrated' }, structuredJson: { status: 'passed_once' } }
  });
  assert.equal(selectNOVAModelFromRegistry('research'), 'ollama:model-tools');
  assert.equal(selectNOVAModelFromRegistry('reasoning'), 'ollama:model-json');
  assert.deepEqual(getNOVAModelFallbacks({ requireToolCalling: true, exclude: 'model-tools' }), []);
  assert.deepEqual(getNOVAModelFallbacks({ requireToolCalling: false, exclude: 'model-json' }), ['model-tools']);
  const saved = await persistNOVAModelRegistry(file);
  assert.equal(saved.count, 2);
  const raw = await fs.readFile(file, 'utf8');
  assert.equal(raw.includes('messages'), false);
  await fs.writeFile(file, JSON.stringify({ version: '0.2.0', models: [{
    provider: 'ollama', model: 'restored-model',
    capabilities: { toolCalling: true, structuredJson: false, text: true, vision: true },
    evidence: { toolCalling: 'passed_once', structuredJson: 'not_tested' }
  }]}));
  const loaded = await loadNOVAModelRegistry(file);
  assert.equal(loaded.loaded, true);
  assert.equal(loaded.count, 1);
  assert.equal(listNOVAModelRegistry()[0].model, 'restored-model');
  assert.equal(listNOVAModelRegistry()[0].capabilities.vision, false);
  await fs.writeFile(file, '{broken');
  assert.equal((await loadNOVAModelRegistry(file)).reason, 'invalid_json');
  assert.throws(() => registerNOVAModelEvaluation({ provider: 'groq', model: 'x', probes: {} }), /Invalid evaluated model/);
} finally {
  await fs.rm(dir, { recursive: true, force: true });
}
console.log('NOVA model registry tests passed.');
