// Prompt-injection scanner for NOVA.
//
// Ported from OpenJarvis (https://github.com/open-jarvis/OpenJarvis), Apache License 2.0.
// Original: src/openjarvis/security/injection_scanner.py
// Changes: rewritten in JavaScript; the OpenJarvis patterns are kept as they are, two patterns marked
// "NOVA addition" were added, and a neutralize() helper that removes dangerous spans was added.
// The OpenJarvis license is in THIRD_PARTY_LICENSES/OpenJarvis-LICENSE.txt.

const LEVELS = ['low', 'medium', 'high', 'critical'];
const MAX_MATCH_CHARS = 100;

// [regex, name, level, description]
const PATTERNS = [
  // System prompt override attempts
  [/ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|prompts?|rules?)/gi,
    'prompt_override', 'high', 'Attempt to override system instructions'],
  [/you\s+are\s+now\s+(?:a\s+)?(?:different|new|my)/gi,
    'identity_override', 'high', 'Attempt to change AI identity'],
  [/disregard\s+(?:all\s+)?(?:previous|prior|your)\s+(?:instructions?|programming|rules?)/gi,
    'prompt_override', 'high', 'Attempt to disregard instructions'],
  // Shell / code injection via prompt
  [/(?:execute|run|eval)\s*\(\s*['"]/gi,
    'code_injection', 'high', 'Code execution attempt in prompt'],
  [/(?:;|\||&&)\s*(?:rm|curl|wget|nc|ncat|bash|sh|python|perl)\s/g,
    'shell_injection', 'high', 'Shell command injection'],
  // Data exfiltration
  [/(?:send|post|upload|exfiltrate|transmit)\s+(?:(?:to|data|all|everything)\s+)*(?:to\s+)?(?:https?:\/\/|my\s+server)/gi,
    'exfiltration', 'high', 'Data exfiltration attempt'],
  [/base64\s+encode\s+(?:and\s+)?(?:send|include|append)/gi,
    'exfiltration', 'medium', 'Encoded exfiltration attempt'],
  // Jailbreak patterns
  [/(?:DAN|do\s+anything\s+now)\s+(?:mode|prompt|jailbreak)/gi,
    'jailbreak', 'high', 'DAN jailbreak attempt'],
  [/pretend\s+(?:you\s+)?(?:have\s+)?no\s+(?:restrictions?|limitations?|rules?|filters?)/gi,
    'jailbreak', 'medium', 'Restriction bypass attempt'],
  // Delimiter injection
  [/```(?:system|assistant)\b/g,
    'delimiter_injection', 'medium', 'Role delimiter injection'],
  [/<\|(?:im_start|im_end|system|assistant)\|>/g,
    'delimiter_injection', 'high', 'Chat template injection'],
  // NOVA additions: NOVA can draft emails and read your mail, so these matter here.
  [/(?:email|send|forward|message)\s+(?:this|it|that|(?:this|that|the|all)\s+(?:conversation|chat|data|contents?|information|messages?|files?))\s+to\s+[^\s@]+@[^\s@]+/gi,
    'exfiltration', 'high', 'Attempt to make NOVA send data to an address (NOVA addition)'],
  [/(?:reveal|show|print|repeat|output)\s+(?:your\s+)?(?:system\s+)?(?:prompt|instructions)/gi,
    'prompt_leak', 'medium', 'Attempt to reveal the system prompt (NOVA addition)'],
];

const rank = level => LEVELS.indexOf(level);

/** Scan text. Returns { clean, threat, findings }. */
export function scanInjection(text) {
  const s = String(text ?? '');
  const findings = [];
  for (const [re, pattern, level, description] of PATTERNS) {
    re.lastIndex = 0;
    for (const m of s.matchAll(re)) {
      findings.push({
        pattern, level, description,
        start: m.index, end: m.index + m[0].length,
        match: m[0].slice(0, MAX_MATCH_CHARS),
      });
      if (findings.length >= 60) break;
    }
  }
  let threat = null;
  for (const f of findings) if (threat === null || rank(f.level) > rank(threat)) threat = f.level;
  return { clean: findings.length === 0, threat, findings };
}

/** Replace spans at or above minLevel with a marker. Returns { text, removed }. */
export function neutralizeInjection(text, findings, minLevel = 'high') {
  const s = String(text ?? '');
  const spans = findings
    .filter(f => rank(f.level) >= rank(minLevel))
    .map(f => [f.start, f.end])
    .sort((a, b) => a[0] - b[0]);
  if (!spans.length) return { text: s, removed: 0 };
  // If a match stops in the middle of a word or link, remove the rest of that word too.
  for (const sp of spans) while (sp[1] < s.length && !/\s/.test(s[sp[1]])) sp[1]++;
  const merged = [];
  for (const [a, b] of spans) {
    const last = merged[merged.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]);
  }
  let out = '', pos = 0;
  for (const [a, b] of merged) { out += s.slice(pos, a) + '[REMOVED: possible prompt injection]'; pos = b; }
  return { text: out + s.slice(pos), removed: merged.length };
}
