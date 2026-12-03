# NOVA 7B model training (online-first)

This is the starting point for NOVA's own fine-tuned model. It does not replace the Android app or server yet.

## Model and method

- Base: `Qwen/Qwen2.5-7B-Instruct`.
- Method: 4-bit QLoRA with PEFT.
- Output: a LoRA adapter, not a newly pretrained foundation model.
- Review the upstream model card and license before redistributing model weights or adapters.

The starter chat data and tool-call seed are only smoke-test material, not enough to produce a useful production assistant. The trainer requires at least 100 reviewed examples by default to prevent accidental training on a tiny dataset. `--allow-small-dataset` exists only for explicit pipeline smoke tests and must not be used for a release model.

## Supported training records

Each JSONL line is an object with a `messages` array. Optional `tools` uses OpenAI function-tool schema format.

Plain chat:
```json
{"messages":[{"role":"user","content":"...?"},{"role":"assistant","content":"..."}]}
```

Tool interaction:
```json
{"tools":[{"type":"function","function":{"name":"example_tool","description":"...","parameters":{"type":"object","properties":{} }}}],"messages":[{"role":"user","content":"...?"},{"role":"assistant","content":null,"tool_calls":[{"id":"call_1","type":"function","function":{"name":"example_tool","arguments":"{}"}}]},{"role":"tool","tool_call_id":"call_1","content":"...result..."},{"role":"assistant","content":"..."}]}
```

The validator checks tool schema names, JSON arguments, matching tool-call IDs, message order, and likely credential leaks. The trainer creates a separate assistant-only target for each assistant turn, so it can learn both the structured tool-call turn and the final response. It uses the tokenizer's chat template with the supplied tool schemas.

`training/data/tool-format-smoke.jsonl` uses a deliberately fake `demo_lookup` function to test the data format only. It is not a real NOVA tool. `training/data/nova-tools-seed.jsonl` adds a few synthetic examples using names and parameter schemas copied from the current server registry (`get_weather`, `web_search`, `propose_phone_action`, and `create_text_file`). The tool outputs are illustrative fixtures, not live results. These few records are only a format/behavior seed, not a capable training corpus. Before expanding them, derive tool names and schemas from the actual server registry and review their arguments and outputs. Never invent tool names or schemas.

## Free-budget workflow

1. Use a free GPU notebook if one is available; GPU availability and quota are not guaranteed.
2. Clone the repository and install `training/requirements.txt`.
3. Validate: `python training/validate_dataset.py training/data/starter.jsonl`.
4. Do not train on the starter files. Build a reviewed `training/data/curated.jsonl` with at least 100 examples first; the trainer refuses smaller datasets by default. Then train: `python training/train_qlora.py --data training/data/curated.jsonl --output ./nova-7b-adapter`.
5. Run the structural evaluation after training: `python training/evaluate_adapter.py --adapter ./nova-7b-adapter/adapter --data training/eval/tool-use.jsonl`. The script writes a JSON report and returns a non-zero exit code if any case fails.
6. Review generated outputs manually and add adversarial tests for malformed arguments, prompt injection, privacy, and approval bypass before deployment. The current held-out set is only a smoke-test suite, not a release benchmark. The 100-example training guard is a minimum workflow check, not a claim that 100 examples are enough for a capable assistant.
7. Keep adapter artifacts outside Git; save checkpoints to durable storage.

A free notebook can disconnect, run out of GPU quota, or lack sufficient VRAM. Always-on GPU inference hosting is generally not sustainably free.

## Evaluation harness\n\n`training/evaluate_adapter.py` loads a saved PEFT adapter, runs the held-out cases in `training/eval/tool-use.jsonl`, and checks the generated Qwen-style `<tool_call>` blocks for the expected tool and required argument values. It also tests that a simple general-knowledge question does not trigger a tool. Run `python training/evaluate_adapter.py --self-test` to test the parser without downloading a model or using a GPU. GitHub Actions validates the evaluation data and parser; it does not train or score the model. A passing structural score does not prove that tool outputs are true, that a generated action is authorized, or that the model is safe. The server must continue validating every tool call and requiring confirmation for sensitive actions.\n\n## Safety boundary

Fine-tuning does not grant permissions or execute phone actions. The existing NOVA server tool registry, Android bridge, authentication, rate limits, and approval gates remain authoritative. Model-generated tool requests must be validated by trusted application code. Sensitive actions must continue to require user approval. Do not train on personal information, private conversations, credentials, API keys, or data you lack rights to use.

## Current limitations

- The QLoRA pipeline now supports structured tool-call training format, but no training run has been completed and no adapter has been evaluated.
- The fake tool fixture tests only data validation; it does not prove that the model can call NOVA's real tools.
- The custom `nova` provider hook is dormant until a compatible HTTPS endpoint, model ID, and server-side API key are configured.
- No hosted 7B inference endpoint is included. Keep the existing provider fallback active until a real adapter has been trained, evaluated, deployed, and tested against NOVA's live tool registry.

## Google Colab notebook

Open [`NOVA_7B_QLoRA_Training.ipynb`](./NOVA_7B_QLoRA_Training.ipynb) in Google Colab to check for a GPU, mount Google Drive for checkpoints, install dependencies, validate your reviewed `curated.jsonl`, run QLoRA, and execute the held-out structural evaluation. Upload the reviewed dataset to `MyDrive/NOVA-training/curated.jsonl` first. The notebook does not guarantee free GPU availability, and it does not deploy a model endpoint. Read [`DATASET_CURATION.md`](./DATASET_CURATION.md) before preparing data.

## Public-data-only policy

NOVA's training corpus must not include the owner's personal data, private chats, files, account information, or personal identifiers. See [`PUBLIC_DATA_SOURCES.md`](./PUBLIC_DATA_SOURCES.md) for candidate open sources and important per-dataset license caveats. Validate provenance with `python training/validate_public_corpus.py PATH.jsonl`, then validate the exported chat data with `python training/validate_dataset.py PATH.jsonl`. The provenance validator is a metadata check, not a fact-checker or legal approval. Do not assume that all content on a public platform is licensed for training.
