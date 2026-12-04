/**
 * NOVA in-process model registry.
 * Only explicit evaluation results are registered; state resets on server restart.
 */
export const NOVA_MODEL_REGISTRY_VERSION = '0.1.0';
const models = new Map();

export function registerNOVAModelEvaluation(evaluation) {
  const provider = String(evaluation?.provider || '').trim().toLowerCase();
  const model = String(evaluation?.model || '').trim();
  if (provider !== 'ollama' || !model || model.length > 160 ||
      /[\r\n\0]/.test(model)) {
    throw new TypeError('Invalid evaluated model identity');
  }
  const probes = evaluation?.probes || {};
  const toolCalling = probes.toolCalling?.status === 'passed_once';
  const structuredJson = probes.structuredJson?.status === 'passed_once';
  const entry = Object.freeze({
    provider,
    model,
    evaluatedAt: String(evaluation.evaluatedAt || new Date().toISOString()),
    capabilities: Object.freeze({
      text: toolCalling || structuredJson,
      toolCalling,
      structuredJson,
      vision: false,
      contextLength: null
    }),
    evidence: Object.freeze({
      toolCalling: String(probes.toolCalling?.status || 'not_tested'),
      structuredJson: String(probes.structuredJson?.status || 'not_tested')
    })
  });
  models.set(provider + ':' + model, entry);
  return entry;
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
