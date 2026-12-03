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

The current default remains local Ollama and the configured local model. Optional per-profile overrides use provider:model syntax:

    NOVA_MODEL_GENERAL=ollama:qwen2.5:7b-instruct
    NOVA_MODEL_REASONING=ollama:<your-reasoning-model>
    NOVA_MODEL_CODING=ollama:<your-coding-model>
    NOVA_MODEL_RESEARCH=ollama:<your-tool-capable-model>
    NOVA_MODEL_VISION=ollama:<your-vision-model>

Do not add a profile override until the model is actually installed, reachable and tested. Provider availability remains governed by NOVA_PROVIDER_ORDER and each provider's own configuration. No paid provider is silently enabled.

## Selection behavior

NOVA first detects image input, then code/debugging requests, research requests, multi-step planning requests, and otherwise selects general. The selected model remains an interchangeable backend. A user request can still require multiple tools; profile selection does not grant permissions.

## Honest capability state

This module selects a configured profile only. It does not verify model quality, context length, tool-call reliability, vision support, model loading or inference success. Those must be checked by runtime status and evaluation tests.
