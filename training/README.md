# NOVA 7B model training (online-first)

This directory is the starting point for NOVA's own fine-tuned model. It does **not** replace the current Android app or its server yet.

## Model choice

- Base: `Qwen/Qwen2.5-7B-Instruct` (7B-class instruction model).
- Method: 4-bit QLoRA with PEFT.
- Output: a small adapter, not a newly pretrained foundation model.
- License: review the upstream model card and license before redistributing any weights or adapter.

The starter dataset is deliberately tiny. It is only a smoke-test seed, **not enough data to produce a useful production assistant**. Build and review a larger, diverse dataset before treating a trained adapter as NOVA intelligence.

## Free-budget workflow

1. Open a free GPU notebook environment such as Google Colab (GPU availability is not guaranteed).
2. Clone this repository and install `training/requirements.txt`.
3. Check the dataset: `python training/validate_dataset.py training/data/starter.jsonl`.
4. Run `python training/train_qlora.py --data training/data/starter.jsonl --output ./nova-7b-adapter`.
5. Download and preserve the adapter artifact. Do not commit model weights to Git.
6. Evaluate it on held-out prompts before considering deployment.

A free notebook may disconnect, run out of GPU quota, or lack enough VRAM. The script does not promise a completed 7B run on every free session. Save checkpoints and keep the dataset in durable storage.

## Data format currently supported

One JSON object per line, with a conversation ending in a plain-text assistant response:

```json
{"messages":[{"role":"user","content":"...?"},{"role":"assistant","content":"..."}]}
```

The current validator and trainer support plain-text `system`, `user`, and `assistant` messages only. OpenAI-style `tool_calls` and `tool` result messages are **not yet supported by this training baseline**. Do not add tool-call records until the tool-aware data pipeline and tests are implemented.

Use only data you have rights to use. Remove personal information, credentials, API keys, private conversations, and sensitive data.

## Important architecture boundary

Fine-tuning teaches response patterns; it does not grant phone permissions or execute tools. NOVA's existing server tool registry, Android bridge, authentication, and approval gates remain authoritative. Model-generated tool requests must always be validated and executed by trusted application code; sensitive actions must continue to require user approval.

## Current limitations

- QLoRA training infrastructure exists, but no training run has been completed and no adapter has been evaluated.
- The custom `nova` provider hook is present in `server/agent.js`, but it is dormant until a compatible HTTPS model endpoint, model ID, and server-side API key are configured.
- The starter examples are smoke-test material, not a production dataset.
- No hosted 7B inference endpoint is included. Always-on GPU hosting is generally not sustainably free.
- Keep the existing provider fallback active until a NOVA adapter has been trained, evaluated, deployed, and tested with the agent's real tool-calling flow.
