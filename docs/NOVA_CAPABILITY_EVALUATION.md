# NOVA Model Capability Evaluation

Version: 0.1.0

This module runs two bounded, harmless inference probes against the configured
Ollama-compatible model endpoint:

- **Tool calling:** asks the model to call a synthetic `nova_capability_probe`
  function. The function is never executed; the evaluator only inspects the
  model response.
- **Structured JSON:** requests a one-field JSON object and validates the
  returned content.

A successful result is labelled `passed_once`, not a general guarantee of
reliability. A failed or unsupported response is `not_demonstrated`; transport
exceptions are `probe_error`.

Vision and context length remain `not_tested`. They must not be inferred from
model names or metadata. This evaluation sends two small inference requests and
may consume compute or provider quota. It does not invoke NOVA tools, access
user data, or perform external actions.

Tests use injected fake fetch responses and do not contact a model server.

A successful evaluation is also registered by the server's in-process model registry. See `docs/NOVA_MODEL_REGISTRY.md` for how preliminary probe evidence influences research and reasoning model selection.
