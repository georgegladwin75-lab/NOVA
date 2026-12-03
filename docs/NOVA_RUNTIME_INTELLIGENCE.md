# NOVA Runtime Intelligence

Version: 0.1.0

This module performs conservative Ollama runtime discovery for the authenticated
`GET /api/model/status` endpoint.

## What it checks

- Validates the configured HTTP(S) endpoint and rejects embedded credentials.
- Queries Ollama's native `/api/tags` endpoint for installed models.
- Falls back to OpenAI-compatible `/v1/models` when the native endpoint is unavailable.
- Reports server reachability separately from whether a model list was understood.
- Reports configured-model presence as true, false, or unknown.
- Limits returned model names and never returns API keys or raw upstream response bodies.

## Important capability rules

A model appearing in a model list does not prove that it supports reliable tool
calling, vision, structured output, or a particular context length. Those
capabilities remain `unknown` until a separate, controlled evaluation verifies
them. This milestone intentionally does not send generation or tool-execution
probes.

## Limitations

- Runtime discovery currently covers Ollama only.
- Discovery is a point-in-time health check, not durable monitoring.
- A compatible proxy may expose neither model-list endpoint; in that case the
  server can be reachable while model availability remains unknown.
- The configured endpoint comes from server environment configuration, not
  user request input.
- No model is downloaded or installed by this module.

## Test

`npm run test:nova-runtime` uses injected fake fetch responses and makes no
external network requests.
