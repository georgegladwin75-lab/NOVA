/**
 * NOVA cloud AI routing safety policy.
 * Only explicitly free OpenRouter models and an operator-confirmed strict-free
 * OmniRoute instance may receive requests. All other providers fail closed.
 */
const KNOWN_PROVIDERS = new Set(['omniroute', 'openrouter', 'groq', 'gemini', 'cloudflare']);

export function getProviderOrder(env = process.env) {
  const raw = env.NOVA_PROVIDER_ORDER || 'omniroute,openrouter';
  const seen = new Set();
  return raw.split(',')
    .map(value => value.trim().toLowerCase())
    .filter(value => KNOWN_PROVIDERS.has(value) && !seen.has(value) && seen.add(value));
}

export function isFreeModel(provider, model, env = process.env) {
  const name = String(provider || '').toLowerCase();
  const selected = String(model || '').trim();

  if (name === 'openrouter') return /:free$/i.test(selected);
  if (name === 'omniroute') {
    return selected === 'auto' && env.NOVA_OMNIROUTE_FREE_ONLY_CONFIRMED === 'true';
  }

  // Groq, Gemini and Cloudflare can incur charges or overage. They are never
  // automatic fallbacks in NOVA's zero-cost policy.
  return false;
}

export function getPreferredModel(_hasImage, _env = process.env) {
  // OmniRoute is attempted first only if strict-free mode was explicitly
  // confirmed; otherwise providerConfig skips it and tries OpenRouter :free.
  return 'omniroute:auto';
}
