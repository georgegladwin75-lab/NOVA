# NOVA task evaluation v0.1

The task evaluation module validates reviewed, versioned benchmark suites and scores only deterministic checks.

## Supported task types
- `exact`: exact text match after trimming surrounding whitespace.
- `json_exact`: parsed JSON structural equality; object key order is ignored.
- `tool_call_exact`: exact tool name and JSON argument structure; object key order is ignored.
- `human_rubric`: records a human-review requirement and deliberately returns no numeric score.

Supported capability labels are reasoning, coding, factuality, tool_selection, vision and safety. A label describes the task category; it does not imply that a model has passed that capability.

## Provenance and privacy requirements
Every task needs a stable ID, suite version, prompt, source provenance, `personal_data: false`, and human approval. Synthetic tasks require a generation specification. Public/licensed tasks require a reference, license, attribution and explicit human license review.

This validator cannot detect all personal information, verify factual correctness, or establish legal rights. Reviewers must inspect task text and source material. Never use private chats, files, device contents, credentials or connected-account data.

## Run tests
`npm run test:nova-evaluation`

The module does not execute model-generated code, call real tools, use an LLM judge, or calculate a general intelligence score. Coding execution and factuality/vision quality evaluation need separately sandboxed and reference-grounded harnesses.
