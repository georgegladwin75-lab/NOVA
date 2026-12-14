# NOVA Intelligence Engine

The Intelligence Engine is a model-independent task router. It classifies incoming requests into a small set of task profiles and chooses a configured model backend for that profile.

## Profiles

- general — everyday conversation.
- reasoning — multi-step analysis and planning.
- coding — programming and debugging.
- research — research synthesis alongside NOVA's retrieval tools.
- vision — image/screenshot requests.

This is routing infrastructure, not a new trained model. Profile names do not guarantee a model supports the capability. In particular, vision requires a configured vision-capable model and tool use requires a model/runtime that supports the tool-call protocol.

## Configuration

The default provider order is `groq,gemini,openrouter`, with Groq selected as the default reasoning backend. Configure the credentials and model names for the providers you choose. Optional per-profile overrides use provider:model syntax:

    NOVA_PROVIDER_ORDER=groq,gemini,openrouter
    NOVA_DEFAULT_PROVIDER=groq
    NOVA_MODEL_GENERAL=groq:openai/gpt-oss-120b
    NOVA_MODEL_REASONING=groq:openai/gpt-oss-120b

Do not add a profile override until the model is configured, reachable and evaluated. Provider availability remains governed by NOVA_PROVIDER_ORDER and each provider's own credentials. Free quotas are provider-controlled and are not guaranteed. Ollama is retained only as an explicit legacy option; it is not the default and must not be silently selected.

## Selection behavior

NOVA first detects image input, then code/debugging requests, research requests, multi-step planning requests, and otherwise selects general. The selected model remains an interchangeable backend. A user request can still require multiple tools; profile selection does not grant permissions.

## Honest capability state

This module selects a configured profile only. It does not verify model quality, context length, tool-call reliability, vision support, model loading or inference success. Those must be checked by runtime status and evaluation tests.
