/**
 * NOVA cloud AI routing safety policy.
 * Only allowlisted Groq Free-plan models after explicit operator confirmation,
 * explicitly free OpenRouter models, and a strict-free OmniRoute instance may receive requests.
 */
const KNOWN_PROVIDERS = new Set(['omniroute', 'groq', 'openrouter', 'gemini', 'cloudflare']);
const GROQ_FREE_MODELS = new Set(['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b']);

export function getProviderOrder(env = process.env) {
  const raw = env.NOVA_PROVIDER_ORDER || 'omniroute,groq,openrouter';
  const seen = new Set();
  return raw.split(',')
    .map(value => value.trim().toLowerCase())
    .filter(value => KNOWN_PROVIDERS.has(value) && !seen.has(value) && seen.add(value));
}

export function isFreeModel(provider, model, env = process.env) {
  const name = String(provider || '').toLowerCase();
  const selected = String(model || '').trim();

  if (name === 'openrouter') return /:free$/i.test(selected);
  if (name === 'groq') {
    return env.NOVA_GROQ_FREE_ONLY_CONFIRMED === 'true' && GROQ_FREE_MODELS.has(selected);
  }
  if (name === 'omniroute') {
    return selected === 'auto' && env.NOVA_OMNIROUTE_FREE_ONLY_CONFIRMED === 'true';
  }

  // Gemini and Cloudflare can incur charges or overage. They remain blocked.
  // Groq is allowed only for the documented free-tier model IDs and only after
  // the operator explicitly confirms the account is on Groq's Free plan.
  return false;
}

export function getPreferredModel(_hasImage, _env = process.env) {
  // Provider order is enforced separately: OmniRoute requires strict-free confirmation,
  // Groq requires the Free-plan confirmation and an allowlisted model, then OpenRouter :free.
  return 'omniroute:auto';
}
