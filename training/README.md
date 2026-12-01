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

## Data format

One JSON object per line:

```json
{"messages":[{"role":"user","content":"...?"},{"role":"assistant","content":"..."}]}
```

Use only data you have rights to use. Remove personal information, credentials, API keys, private conversations, and sensitive data. Include examples for tool selection, but never train the model to bypass NOVA's server-side approval checks.

## Important architecture boundary

Fine-tuning teaches response patterns; it does not grant phone permissions or execute tools. NOVA's existing server tool registry, Android bridge, authentication, and approval gates remain authoritative. The model may propose a tool call; trusted application code must validate and execute it.

## Current limitations

- This is a training scaffold only; it is not yet connected to `server/agent.js` or the Android app.
- The starter examples are smoke-test material, not a production dataset.
- No hosted 7B inference endpoint is included. Always-on GPU hosting is generally not sustainably free.
- Keep the existing Groq integration as the current runtime until a separate provider adapter is implemented, tested, and deployed.
