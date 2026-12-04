# NOVA Model Registry

Version: 0.1.0

The in-process registry stores models only after the explicit capability
evaluation endpoint returns. It does not infer capability from a model name.

Routing rules:
- Research can prefer a model whose tool-calling probe passed once.
- Reasoning can prefer a model whose structured-JSON probe passed once.
- Vision is never auto-routed because no vision probe exists yet.
- General and coding keep the configured defaults because there is not yet
  enough benchmark evidence to rank models for those tasks.
- Explicit profile/general environment overrides always take precedence.

A `passed_once` result is preliminary evidence, not a reliability guarantee.
The registry is in memory and is cleared when the server restarts. Persistent
storage, repeatability scoring, latency benchmarks and multi-model evaluation
are future work. Only Ollama is currently eligible for automatic registry
selection. No model is downloaded or installed by this module.
