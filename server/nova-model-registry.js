/**
 * NOVA model registry with optional atomic JSON persistence.
 * Persisted data contains model identifiers and test evidence only, never prompts.
 */
import fs from 'node:fs/promises';
import path from 'node:path';

export const NOVA_MODEL_REGISTRY_VERSION = '0.2.0';
const models = new Map();
const DEFAULT_PATH = path.resolve(process.env.NOVA_MODEL_REGISTRY_PATH || 'data/nova-model-registry.json');
const MAX_REGISTRY_BYTES = 1024 * 1024;

function safeEntry(value) {
  const provider = String(value?.provider || '').trim().toLowerCase();
  const model = String(value?.model || '').trim();
  if (provider !== 'ollama' || !model || model.length > 160 || /[\r\n\0]/.test(model)) return null;
  const capabilities = value?.capabilities || {};
  const evidence = value?.evidence || {};
  return {
    provider,
    model,
    evaluatedAt: typeof value.evaluatedAt === 'string' ? value.evaluatedAt.slice(0, 40) : new Date().toISOString(),
    capabilities: {
      text: capabilities.text === true,
      toolCalling: capabilities.toolCalling === true,
      structuredJson: capabilities.structuredJson === true,
      vision: false,
      contextLength: null
    },
    evidence: {
      toolCalling: ['passed_once','not_demonstrated','probe_error','not_tested'].includes(evidence.toolCalling) ? evidence.toolCalling : 'not_tested',
      structuredJson: ['passed_once','not_demonstrated','probe_error','not_tested'].includes(evidence.structuredJson) ? evidence.structuredJson : 'not_tested'
    }
  };
}

export function registerNOVAModelEvaluation(evaluation) {
  const probes = evaluation?.probes || {};
  const entry = safeEntry({
    provider: evaluation?.provider,
    model: evaluation?.model,
    evaluatedAt: evaluation?.evaluatedAt,
    capabilities: {
      toolCalling: probes.toolCalling?.status === 'passed_once',
      structuredJson: probes.structuredJson?.status === 'passed_once',
      text: probes.toolCalling?.status === 'passed_once' || probes.structuredJson?.status === 'passed_once'
    },
    evidence: {
      toolCalling: probes.toolCalling?.status,
      structuredJson: probes.structuredJson?.status
    }
  });
  if (!entry) throw new TypeError('Invalid evaluated model identity');
  models.set(entry.provider + ':' + entry.model, entry);
  return { ...entry, capabilities: { ...entry.capabilities }, evidence: { ...entry.evidence } };
}

export function listNOVAModelRegistry() {
  return [...models.values()].map(entry => ({
    ...entry,
    capabilities: { ...entry.capabilities },
    evidence: { ...entry.evidence }
  }));
}

export function selectNOVAModelFromRegistry(profile, registry = listNOVAModelRegistry()) {
  const required = profile === 'research' ? 'toolCalling'
    : profile === 'reasoning' ? 'structuredJson'
    : profile === 'vision' ? 'vision'
    : null;
  if (!required) return null;
  const candidates = registry.filter(item =>
    item?.provider === 'ollama' &&
    item?.capabilities?.[required] === true &&
    typeof item.model === 'string' && item.model
  );
  candidates.sort((a, b) =>
    String(b.evaluatedAt || '').localeCompare(String(a.evaluatedAt || ''))
  );
  return candidates.length ? candidates[0].provider + ':' + candidates[0].model : null;
}

export function getNOVAModelFallbacks({ requireToolCalling = false, exclude = '' } = {}) {
  return listNOVAModelRegistry()
    .filter(item => item.provider === 'ollama' &&
      item.model !== exclude &&
      (requireToolCalling ? item.capabilities.toolCalling : item.capabilities.text))
    .sort((a, b) => String(b.evaluatedAt).localeCompare(String(a.evaluatedAt)))
    .map(item => item.model);
}

export async function persistNOVAModelRegistry(filePath = DEFAULT_PATH) {
  const target = path.resolve(filePath);
  const payload = JSON.stringify({
    version: NOVA_MODEL_REGISTRY_VERSION,
    savedAt: new Date().toISOString(),
    models: listNOVAModelRegistry()
  }, null, 2);
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.' + process.pid + '.tmp';
  try {
    await fs.writeFile(temp, payload, { encoding: 'utf8', mode: 0o600 });
    await fs.rename(temp, target);
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {});
    throw error;
  }
  return { saved: true, count: models.size };
}

export async function loadNOVAModelRegistry(filePath = DEFAULT_PATH) {
  const target = path.resolve(filePath);
  let raw;
  try {
    const stat = await fs.stat(target);
    if (!stat.isFile() || stat.size > MAX_REGISTRY_BYTES) {
      return { loaded: false, count: 0, reason: 'invalid_file' };
    }
    raw = await fs.readFile(target, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return { loaded: true, count: 0, reason: 'not_found' };
    return { loaded: false, count: 0, reason: 'read_error' };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.models) || parsed.models.length > 200) {
      return { loaded: false, count: 0, reason: 'invalid_schema' };
    }
    const restored = new Map();
    for (const item of parsed.models) {
      const entry = safeEntry(item);
      if (entry) restored.set(entry.provider + ':' + entry.model, entry);
    }
    models.clear();
    for (const [key, value] of restored) models.set(key, value);
    return { loaded: true, count: models.size };
  } catch {
    return { loaded: false, count: 0, reason: 'invalid_json' };
  }
}
