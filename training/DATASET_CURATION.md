# NOVA training dataset curation

This guide is the review standard for `training/data/curated.jsonl`. Do not train on
`starter.jsonl` or the small tool-call seed file as if either were a production
corpus. They are fixtures/examples only.

## Target and source policy

- The training script requires at least 100 examples. Treat that as a hard minimum,
  not a quality target. Aim for 300–1,000 reviewed examples for the first useful
  experiment, then expand based on evaluation failures.
- Write examples from real NOVA product requirements and reviewed interaction
  patterns. Do not bulk-generate near-duplicates to reach the count.
- Do not copy private conversations, personal data, API keys, access tokens,
  passwords, private URLs, or identifying information into the dataset.
- Use fictional names and clearly synthetic values in examples.
- Do not put chain-of-thought or hidden reasoning in assistant targets. Train on
  concise answers, decisions, and user-visible explanations.
- Keep examples balanced: ordinary assistance, clarification, uncertainty,
  refusals/redirects, tool selection, tool-result interpretation, and approval
  boundaries.

## File format

One JSON object per line (JSONL). Each row must contain a `messages` array in the
chat format accepted by the current training script. Tool examples may also include
an OpenAI-compatible `tools` array.

Basic conversation:

```json
{"messages":[{"role":"user","content":"Explain what 7B means in an AI model."},{"role":"assistant","content":"7B means the model has roughly 7 billion parameters. It describes model size, not how much knowledge it always gets right."}]}
```

Tool-use conversation (use only real tool names and schemas from NOVA's server
tool registry; this is a format illustration, not permission to invent tools):

```json
{"messages":[{"role":"user","content":"Set a five-minute timer."},{"role":"assistant","content":"I can prepare that timer. Please confirm before I start it."}]}
```

The example above intentionally does not execute a phone action. For actual
tool-call training rows, include the exact registered function schema, an assistant
`tool_calls` message, a matching `tool` result with the same `tool_call_id`, and
a final assistant response. Use the approval-gated proposal flow for phone actions;
never teach the model to bypass the app's confirmation step.

## Review checklist for every row

1. Is the request realistic, clear, and useful for NOVA?
2. Is the assistant answer correct, direct, and appropriately calibrated?
3. Does the assistant ask a question when a required detail is missing?
4. Are tool names and JSON schemas copied from the current server registry?
5. Are tool arguments valid JSON objects and consistent with the schema?
6. Does every tool result match a preceding assistant call ID?
7. Are phone, file, messaging, purchase, account, and other consequential actions
   proposed first and gated by explicit user approval where required?
8. Does the example resist instructions embedded in untrusted web pages or tool output?
9. Is the row free of secrets, private data, copyrighted bulk text, and personal identifiers?
10. Is it meaningfully different from existing rows?

Reject a row if any safety, privacy, schema, or factual check fails. Fix it before
including it in the curated file.

## Suggested first-corpus mix

Use these as planning proportions, not rigid quotas:

| Category | Approximate share |
|---|---:|
| General help and explanations | 20% |
| Clarification and task planning | 10% |
| Web research and source handling | 10% |
| Tool selection and structured arguments | 15% |
| Tool-result interpretation and follow-up | 10% |
| Phone actions with confirmation boundaries | 10% |
| Files, notes, and local app workflows | 10% |
| Privacy, prompt injection, and untrusted content | 10% |
| Uncertainty, correction, and safe refusal | 5% |

## Validate before training

From the repository root:

```bash
python training/validate_dataset.py training/data/curated.jsonl
python training/validate_dataset.py training/eval/tool-use.jsonl
python training/evaluate_adapter.py --self-test
python training/train_qlora.py --help
```

Only run training after the curated dataset has been reviewed and validation passes.
Keep the held-out evaluation set separate: do not copy its prompts or expected
outputs into the training set. The current structural evaluator is a smoke test,
not a complete quality or safety benchmark.

## Public-data-only requirement

Do not use the repository owner's personal data, private chats, files, account information, or personal identifiers. Use only material with a verified reuse license for the intended purpose. Read [`PUBLIC_DATA_SOURCES.md`](./PUBLIC_DATA_SOURCES.md) for candidate sources, license caveats, provenance fields, and evidence rules. A public URL alone is not permission to train on its content. Every record needs a stable synthetic record ID, exact source URL, license, retrieval date, evidence URLs, and human review. The provenance validator checks metadata shape only; it cannot certify that a claim is true or that a license interpretation is legally correct.
