from pathlib import Path
import re, shutil
from datetime import datetime

p = Path("server/agent.js")
s = p.read_text()
backup = Path("backups") / f"agent-before-persistent-{datetime.now():%Y%m%d-%H%M%S}.js"
backup.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2(p, backup)

pattern = r"(const PROVIDER_ORDER = .*?;\n)"
m = re.search(pattern, s, re.S)
if not m:
    raise SystemExit("STOP: Provider configuration not found.")

limit = """
const MAX_AGENT_ROUNDS = Math.max(
  6,
  Math.min(20, Number.parseInt(process.env.NOVA_AGENT_MAX_ROUNDS || '12', 10) || 12)
);
"""
s = s[:m.end()] + limit + s[m.end():]

changes = [
    ("for (let i = 0; i < 6 && final === null; i++) {",
     "for (let i = 0; i < MAX_AGENT_ROUNDS && final === null; i++) {"),
    ("onProgress({ stage: 'thinking', message: 'NOVA is planning the next step.' });",
     "onProgress({ stage: 'thinking', message: `NOVA is planning step ${i + 1} of ${MAX_AGENT_ROUNDS}.` });"),
    ("if (name === 'project_inspect') return JSON.stringify(out).slice(0, 24000);",
     "if (name === 'project_inspect') return JSON.stringify(out).slice(0, 12000);")
]

for old, new in changes:
    if old not in s:
        shutil.copy2(backup, p)
        raise SystemExit("STOP: Expected code not found. Original file restored.")
    s = s.replace(old, new, 1)

old = """const made = ctx.files.length || ctx.cards.length ||
    ctx.drafts.length || ctx.actions.length;
  const reply = (final || '').trim() ||
    (made ? 'Done. It is on your screen.' : 'I could not finish that. Please try again.');

  return {
    reply, model: used,
    cards: ctx.cards, files: ctx.files,
    drafts: ctx.drafts, actions: ctx.actions
  };"""

new = """const completed = Boolean((final || '').trim());
  const reply = completed
    ? final.trim()
    : [
        'I made progress, but reached the execution limit before confirming that the task was complete.',
        ...ctx.progress.slice(-6).map(x => '- ' + x),
        'You can ask me to continue from here.'
      ].join('\\n');

  return {
    reply, model: used,
    taskStatus: completed ? 'completed' : 'incomplete',
    progress: ctx.progress.slice(-12),
    cards: ctx.cards, files: ctx.files,
    drafts: ctx.drafts, actions: ctx.actions
  };"""

if old not in s:
    shutil.copy2(backup, p)
    raise SystemExit("STOP: Final response block not found. Original file restored.")

s = s.replace(old, new, 1)
p.write_text(s)
print("PATCH APPLIED")
print("Backup:", backup)
print("Rounds: 12 default, 20 maximum")
