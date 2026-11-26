// Secret scanner and redactor for NOVA.
//
// Ported from OpenJarvis (https://github.com/open-jarvis/OpenJarvis), Apache License 2.0.
// Original: src/openjarvis/security/scanner.py (SecretScanner)
// Changes: rewritten in JavaScript. The OpenJarvis patterns are kept; patterns marked "NOVA addition"
// cover the services NOVA uses. The PII scanner was not ported because its patterns are US-specific and
// would remove normal phone numbers and email addresses from drafts.

// [name, regex, level]
const PATTERNS = [
  ['openai_key', /sk-[A-Za-z0-9_-]{20,}/g, 'critical'],
  ['anthropic_key', /sk-ant-[A-Za-z0-9_-]{20,}/g, 'critical'],
  ['aws_access_key', /AKIA[0-9A-Z]{16}/g, 'critical'],
  ['github_token', /(?:ghp|gho|ghs|ghr|github_pat)_[A-Za-z0-9_]{36,}/g, 'critical'],
  ['password_assignment', /(?:password|passwd|pwd)\s*[=:]\s*['"]([^'"]{4,})['"]/gi, 'high'],
  ['database_url', /(?:postgres|mysql|mongodb|redis):\/\/[^\s]{10,}/g, 'high'],
  ['private_key', /-----BEGIN (?:RSA )?PRIVATE KEY-----/g, 'critical'],
  ['slack_token', /xox[bpors]-[A-Za-z0-9-]{10,}/g, 'high'],
  ['stripe_key', /(?:sk|pk)_(?:test|live)_[A-Za-z0-9]{20,}/g, 'critical'],
  ['api_secret_assignment', /(?:api_key|secret_key|auth_token)\s*[=:]\s*['"]([^'"]{8,})['"]/gi, 'high'],
  // NOVA additions
  ['groq_key', /gsk_[A-Za-z0-9]{20,}/g, 'critical'],
  ['google_key', /AIza[0-9A-Za-z_-]{30,}/g, 'critical'],
  ['openrouter_key', /sk-or-[A-Za-z0-9_-]{20,}/g, 'critical'],
  ['tavily_key', /tvly-[A-Za-z0-9_-]{16,}/g, 'critical'],
  ['bearer_token', /Bearer\s+[A-Za-z0-9._~+/=-]{20,}/g, 'high'],
  ['nova_device_key', /nvd_[A-Za-z0-9_-]{30,}/g, 'critical'],
];

/** Returns [{ pattern, level, count }] for every kind of secret found. */
export function scanSecrets(text) {
  const s = String(text ?? '');
  const found = [];
  for (const [pattern, re, level] of PATTERNS) {
    re.lastIndex = 0;
    const count = [...s.matchAll(re)].length;
    if (count) found.push({ pattern, level, count });
  }
  return found;
}

/** Replace every secret with [REDACTED:name]. Returns { text, count }. */
export function redactSecrets(text) {
  let out = String(text ?? ''), count = 0;
  for (const [pattern, re] of PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, () => { count++; return `[REDACTED:${pattern}]`; });
  }
  return { text: out, count };
}
