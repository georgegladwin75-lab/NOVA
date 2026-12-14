const SENSITIVE_TERMS = /(password|passcode|api[_ -]?key|secret|token|otp|medical|health|diagnos|medication|bank|credit.?card|debit.?card|financial|account.?number|address|phone|email|precise.?location|aadhaar|passport)/i;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PATTERN = /(?:\+?\d[\d .()-]{8,}\d)/;
const LONG_ID_PATTERN = /\b\d{12}\b/;

export function containsSensitiveMemoryData(value) {
  if (typeof value !== 'string') return true;
  return SENSITIVE_TERMS.test(value) ||
    EMAIL_PATTERN.test(value) ||
    PHONE_PATTERN.test(value) ||
    LONG_ID_PATTERN.test(value);
}

export function memoryCloudConsentRequired(provider, endpoint) {
  if (provider === 'groq') return true;
  if (provider !== 'ollama') return true;
  try {
    const url = new URL(endpoint || 'http://127.0.0.1:11434/v1/chat/completions');
    const host = url.hostname.toLowerCase();
    return !['localhost', '127.0.0.1', '::1'].includes(host);
  } catch {
    return true;
  }
}

export function canProcessMemoryExtraction({ provider, endpoint, cloudConsent }) {
  if (!['ollama', 'groq', 'gemini', 'openrouter', 'cloudflare'].includes(provider)) return false;
  return !memoryCloudConsentRequired(provider, endpoint) || cloudConsent === true;
}
