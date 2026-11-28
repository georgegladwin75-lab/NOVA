# NOVA server and connectivity

NOVA does not depend on Render or any managed hosting provider. The backend is self-hosted and can run on a device or server you control.

## Local phone / same-Wi-Fi use

The intended Android-first setup is to run NOVA's backend on the Android phone and connect the app to `http://127.0.0.1:3001`. For other devices on the same Wi-Fi, use the phone's private LAN address and port `3001`. Keep the server bound to the LAN interface only when LAN access is needed, and keep `NOVA_TOKEN` enabled. Do not expose port `3001` directly to the public internet.

**Current implementation note:** the repository contains the Node.js backend and native Android app, but the Android app does not yet package or automatically start the Node.js backend as an Android service. Until that milestone is completed, the backend must be started separately on a trusted device (for example, the phone's Termux environment) and the app must be configured with that endpoint. This is not considered a finished phone-local-server milestone.

## Self-hosted remote access

For access outside the home network, run the backend on a device you control and place a properly authenticated HTTPS tunnel or reverse proxy in front of it. Keep persistent storage mounted for generated files and integration state. Do not expose the raw HTTP port to the internet. Use a stable HTTPS endpoint and set `NOVA_TRUST_PROXY=true` only when the backend is actually behind a trusted proxy.

## Docker (optional self-hosting)

The included Dockerfile can build a portable server image. Example:

```sh
docker build -t nova-server .
docker run -d --restart unless-stopped -p 3001:3001 -v nova-data:/data --env-file .env nova-server
```

This is an optional packaging method, not a deployment to a hosting company.

## Required settings

- `NOVA_TOKEN`: at least 16 random characters; required by default.
- `STORAGE_DIR`: persistent storage location (Docker image uses `/data`).
- `FILE_RETENTION_DAYS`: generated-file retention period (default 30).
- `NOVA_HOST`: defaults to `0.0.0.0` for LAN/self-hosted ingress. Use `127.0.0.1` for loopback-only operation.
- `NOVA_TRUST_PROXY=true`: only behind a trusted reverse proxy.

Never commit API keys, OAuth tokens, signing keys or personal data. Online AI is disabled unless a supported free provider is explicitly configured; NOVA must never silently fall back to a paid model.
