# NOVA Model Adapter

Version: 0.1.0

The provider-neutral adapter centralizes the HTTP transport for NOVA's currently configured OpenAI-compatible chat-completion backends.

## What it does

- Normalizes provider messages without mutating the conversation input.
- Sends a consistent chat-completion request body.
- Handles optional local bearer authentication (Ollama can run without a key).
- Applies provider-specific OpenRouter headers.
- Returns a normalized response envelope: `ok`, `status`, `data`, and bounded `raw` text.
- Allows an injected fetch implementation for deterministic tests.

## Capability registry

The registry lists protocol-level expectations, not verified model abilities. Tool calling is runtime-dependent; vision depends on the selected model and provider configuration. The adapter currently uses non-streaming requests. Every provider is reported with `runtimeVerified: false` until an actual runtime probe and evaluation suite verifies it.

## Current limitations

- Only OpenAI-compatible chat-completions transport is implemented.
- No streaming, embeddings, audio, batch inference, automatic model download or model lifecycle management.
- No provider health probe or model-list discovery in this module.
- The existing provider allowlist, API-key checks, image guards, free-tier restrictions and provider order remain in `server/agent.js`.
- No paid provider is enabled by this adapter; `NOVA_PROVIDER_ORDER` and each provider's configuration still control availability.
- Provider/model quality, tool-call reliability, context length and vision support are not inferred from the registry.

## Tests

Run:

    npm run test:nova-model-adapter
    npm run test:nova

Tests use a fake fetch implementation and do not contact external model providers.
