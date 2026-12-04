const SENSITIVE_TERMS = /(password|passcode|api[_ -]?key|secret|token|otp|medical|health|diagnos|medication|bank|credit.?card|debit.?card|financial|account.?number|address|phone|email|precise.?location|aadhaar|passport)/i;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE_PATTERN = /(?:\+?\d[\d .()-]{8,}\d)/;
const LONG_ID_PATTERN = /\b\d{12}\b/;

/**
 * Conservative heuristic only. It reduces obvious accidental collection but
 * cannot reliably detect every sensitive fact or identifier.
 */
export function containsSensitiveMemoryData(value) {
  if (typeof value !== 'string') return true;
  return SENSITIVE_TERMS.test(value) ||
    EMAIL_PATTERN.test(value) ||
    PHONE_PATTERN.test(value) ||
    LONG_ID_PATTERN.test(value);
}

export function memoryCloudConsentRequired(provider) {
  return provider === 'groq';
}

export function canProcessMemoryExtraction({ provider, cloudConsent }) {
  if (!['ollama', 'groq'].includes(provider)) return false;
  return !memoryCloudConsentRequired(provider) || cloudConsent === true;
}
