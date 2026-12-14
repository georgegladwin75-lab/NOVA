/**
 * NOVA Intelligence Engine — model-independent task profiling and backend selection.
 *
 * This layer selects a configured backend profile; it does not itself provide
 * reasoning or make unsupported models capable of vision/tool use.
 */

export const NOVA_INTELLIGENCE_VERSION = '0.2.0';
import { selectNOVAModelFromRegistry } from './nova-model-registry.js';

export const NOVA_TASK_PROFILES = Object.freeze({
  general: {
    description: 'General conversation and everyday assistance',
    envKey: 'NOVA_MODEL_GENERAL',
    capabilities: ['text']
  },
  reasoning: {
    description: 'Multi-step analysis, planning and problem solving',
    envKey: 'NOVA_MODEL_REASONING',
    capabilities: ['text', 'structured-output']
  },
  coding: {
    description: 'Programming, debugging and code analysis',
    envKey: 'NOVA_MODEL_CODING',
    capabilities: ['text', 'code']
  },
  research: {
    description: 'Research synthesis using NOVA retrieval tools',
    envKey: 'NOVA_MODEL_RESEARCH',
    capabilities: ['text', 'tool-use']
  },
  vision: {
    description: 'Image and screenshot understanding',
    envKey: 'NOVA_MODEL_VISION',
    capabilities: ['text', 'vision']
  }
});

function latestUserText(messages = []) {
  const last = [...messages].reverse().find(item => item?.role === 'user');
  if (typeof last?.content === 'string') return last.content;
  if (Array.isArray(last?.content)) {
    return last.content.filter(part => part?.type === 'text')
      .map(part => String(part.text || '')).join(' ');
  }
  return '';
}

/**
 * Selects a task profile from the request. An explicit per-profile model
 * override uses provider:model syntax, e.g. ollama:qwen2.5:7b-instruct.
 */
export function selectNOVAIntelligenceProfile({
  messages = [],
  hasImage = false,
  env = process.env,
  registryModels = []
} = {}) {
  const text = latestUserText(messages);
  let profile = 'general';

  if (hasImage) profile = 'vision';
  else if (/\b(code|coding|program|debug|typescript|javascript|python|java|kotlin|sql|stack trace|build error)\b/i.test(text)) {
    profile = 'coding';
  } else if (/\b(research|latest|current|compare sources|verify|fact.check|find sources|web search)\b/i.test(text)) {
    profile = 'research';
  } else if (/\b(plan|strategy|architecture|design|analyse|analyze|reason|step by step|complex|multi.step)\b/i.test(text)) {
    profile = 'reasoning';
  }

  const profileConfig = NOVA_TASK_PROFILES[profile];
  const explicit = String(env[profileConfig.envKey] || '').trim();
  const general = String(env.NOVA_MODEL_GENERAL || '').trim();
  const provider = String(env.NOVA_DEFAULT_PROVIDER || 'groq').trim().toLowerCase();
  const defaultModel = provider === 'groq'
    ? (env.GROQ_MODEL || 'openai/gpt-oss-120b')
    : provider === 'gemini'
      ? (env.GEMINI_MODEL || 'gemini-3.1-flash-lite')
      : provider === 'openrouter'
        ? (env.OPENROUTER_MODEL || 'inclusionai/ling-3.2-flash:free')
        : provider === 'cloudflare'
          ? (env.CLOUDFLARE_MODEL || '@cf/meta/llama-3.2-3b-instruct')
          : (profile === 'vision'
              ? (env.NOVA_LOCAL_VISION_MODEL || env.NOVA_LOCAL_MODEL || 'qwen2.5:7b-instruct')
              : (env.NOVA_LOCAL_MODEL || 'qwen2.5:7b-instruct'));

  // The local Ollama registry is consulted only when the user explicitly selects
  // Ollama as the default provider; it must not silently re-enable offline inference.
  const registered = provider === 'ollama'
    ? selectNOVAModelFromRegistry(profile, registryModels)
    : null;
  const preferredModel = explicit || general || registered || (provider + ':' + defaultModel);

  return Object.freeze({
    profile,
    description: profileConfig.description,
    capabilities: [...profileConfig.capabilities],
    preferredModel,
    configuredOverride: Boolean(explicit || general),
    registrySelected: Boolean(!explicit && !general && registered),
    selectionEvidence: registered && !explicit && !general ? 'capability_probe_passed_once' : 'configured_default_or_override'
  });
}

/** Human-readable capability inventory; runtime verification remains separate. */
export function getNOVAIntelligenceCapabilities() {
  return Object.entries(NOVA_TASK_PROFILES).map(([id, item]) => ({
    id,
    description: item.description,
    expectedCapabilities: [...item.capabilities],
    configuredBy: item.envKey
  }));
}
