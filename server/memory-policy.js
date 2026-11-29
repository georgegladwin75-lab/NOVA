const BLOCKED_MEMORY_CONTENT = /(password|passcode|api[_ -]?key|secret|token|otp|medical|health|diagnos|medication|bank|credit.?card|debit.?card|financial|account.?number|address|phone.?number|email.?address|precise.?location|aadhaar|passport|religion|religious|political|sexual.?orientation|sex.?life|\brace\b|ethnic|trade.?union|union.?membership|criminal.?history|criminal.?record|disability|immigration.?status|gender.?identity)/i;

export function containsSensitiveMemoryContent(value) {
  return typeof value !== 'string' || BLOCKED_MEMORY_CONTENT.test(value);
}

function safeMemoryText(value) {
  return typeof value === 'string' &&
    value.trim().length > 0 &&
    value.trim().length <= 200 &&
    !containsSensitiveMemoryContent(value);
}

function normalize(value) {
  return String(value || '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function sanitizeMemoryActions(parsed, existingMemories = []) {
  if (!parsed || !Array.isArray(parsed.actions)) return [];

  const existing = existingMemories.filter(item =>
    item && typeof item.id === 'string' && safeMemoryText(item.content)
  );
  const validIds = new Set(existing.map(item => item.id));
  const known = new Set(existing.map(item => normalize(item.content)));
  const updated = new Set();
  const actions = [];

  for (const action of parsed.actions.slice(0, 30)) {
    if (actions.length >= 3) break;
    if (!action || !safeMemoryText(action.content)) continue;
    const content = action.content.trim();
    const key = normalize(content);

    if (action.type === 'add') {
      if (known.has(key)) continue;
      known.add(key);
      actions.push({ type: 'add', content });
      continue;
    }

    if (action.type === 'update' &&
        typeof action.id === 'string' &&
        validIds.has(action.id) &&
        !updated.has(action.id)) {
      const duplicate = existing.some(item =>
        item.id !== action.id && normalize(item.content) === key
      );
      if (duplicate || known.has(key)) {
        known.add(key);
        continue;
      }
      updated.add(action.id);
      actions.push({ type: 'update', id: action.id, content });
      known.add(key);
    }
  }

  return actions;
}
