# NOVA Model Registry

**Scope note (2026-12-14):** This registry currently stores legacy Ollama evaluation records only. Ollama is no longer a default provider and registry records must not silently select it. The current default provider order is Groq, Gemini, then OpenRouter.


Version: 0.2.0

The registry stores only explicitly evaluated Ollama model identifiers,
capability results and timestamps. It never stores prompts, conversations,
images, or user files.

## Persistence

The server loads the registry at startup and saves it after each successful
capability evaluation. The default path is
`data/nova-model-registry.json`; set `NOVA_MODEL_REGISTRY_PATH` to override it.
Writes use a temporary file followed by an atomic rename. The file is limited
to 1 MiB and 200 entries are accepted on load. Registry records are local
configuration/evidence, not training data.

## Routing and fallback

- Research can prefer a model whose tool-calling probe passed once.
- Reasoning can prefer a model whose structured-JSON probe passed once.
- If the preferred Ollama model fails, the agent can try other registered
  models with matching probe evidence. When agent tools are supplied, fallback
  candidates must have passed the tool-calling probe.
- Explicit profile/general environment overrides take precedence.
- Vision is never auto-routed because no controlled vision probe exists.
- General and coding keep configured defaults because no meaningful quality
  benchmark exists for those profiles yet.

A single successful probe is preliminary evidence, not a reliability or
quality guarantee. The model may have been removed after evaluation; a failed
fallback is skipped and normal provider fallback rules continue. Only providers
already enabled in `NOVA_PROVIDER_ORDER` can be used. No paid provider is
silently enabled.

The registry is not a model downloader and does not benchmark answer quality.
Persistent storage, repeatability scoring, latency/quality benchmarks and
controlled vision evaluation remain future work.
