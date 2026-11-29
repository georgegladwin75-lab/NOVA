# VYRA routing inside NOVA

VYRA is NOVA's internal online/offline decision layer. NOVA remains the product and user interface.

## Routing

- **Auto:** use the online engine when the self-hosted NOVA API is reachable. If the server or configured free provider fails, use the loaded native Dhīr model for text-only chat.
- **Online:** use the configured online engine only.
- **Offline:** use the native llama.cpp/Dhīr engine only.
- Image and file analysis require the online engine in this version. Offline Dhīr does not claim multimodal or web access.
- Paid-model fallback is never enabled. Online providers must be explicitly configured and pass the free-model policy.

The router blocks automatic offline fallback for authentication errors and for requests containing images or files. Sensitive tools remain governed by the central server-side tool-risk policy.

## Local model

The Android app imports a GGUF file into app-private storage, verifies its GGUF header and available storage, then loads it through the native llama.cpp engine. The app can unload the model to release memory. Generation cancellation is passed through the Capacitor plugin to the native inference loop.

A device-level test is still required to verify Dhīr generation quality, Malayalam output, memory use and thermal behavior on the target phone.
