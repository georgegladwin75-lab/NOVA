# NOVA server and connectivity

NOVA does not depend on Render or any managed hosting provider. The backend is self-hosted and can run on a device or server you control.

## Local phone / same-Wi-Fi use

The intended Android-first setup is to run NOVA's backend on the Android phone and connect the app to `http://127.0.0.1:3001`. Loopback HTTP is permitted because the traffic stays on the same device. For another device on the same Wi-Fi, use an HTTPS address through a trusted TLS reverse proxy; NOVA rejects non-loopback HTTP and Android blocks cleartext LAN traffic. Keep `NOVA_TOKEN` enabled. Do not expose port `3001` directly to the public internet.

**Current implementation note:** the repository contains the Node.js backend and native Android app, but the Android app does not yet package or automatically start the Node.js backend as an Android service. Until that milestone is completed, the backend must be started separately on a trusted device (for example, the phone's Termux environment) and the app must be configured with that endpoint. This is not considered a finished phone-local-server milestone.

## Self-hosted remote access

For access outside the home network, run the backend on a device you control and place a properly authenticated HTTPS tunnel or reverse proxy in front of it. NOVA requires HTTPS for every non-loopback client. Keep persistent storage mounted for generated files and integration state. Do not expose the raw HTTP port to the internet. Use a stable HTTPS endpoint and set `NOVA_TRUST_PROXY=true` only when the backend is actually behind a trusted proxy.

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
- `NOVA_TRUST_PROXY=true`: only behind a trusted reverse proxy. By default, only a loopback proxy is trusted. For a proxy on another host/container, set `NOVA_TRUST_PROXY_IPS` to its exact source IP address(es), comma-separated.
- `NOVA_DISCOVERY_HTTPS_PORT`: optional HTTPS reverse-proxy port; setting it enables local UDP discovery on port `45872`.

Never commit API keys, OAuth tokens, signing keys or personal data. Online AI is disabled unless a supported free provider is explicitly configured; NOVA must never silently fall back to a paid model.


## Same-Wi-Fi discovery

The Android app can discover NOVA servers using a small UDP broadcast on port `45872`. The discovery response contains only the server name, HTTPS port and a one-time request nonce; it never includes an API token. Discovery is disabled until `NOVA_DISCOVERY_HTTPS_PORT` is set to the port used by the server's trusted HTTPS reverse proxy.

The Android app only fills the discovered HTTPS address into Settings. It does not automatically connect or bypass certificate checks. The TLS certificate must be trusted by Android and valid for the address selected in the app. UDP broadcast may be blocked by guest Wi-Fi or access-point isolation; in that case, enter the HTTPS address manually.


## Matrix Protocol bridge

NOVA can connect to a Matrix homeserver as a dedicated bot account. The bot makes an outbound connection, so it does not require a public inbound port. It only accepts `!nova` commands from explicitly allowlisted Matrix room IDs and sender IDs.

Configure these environment variables on the self-hosted NOVA server:

- `MATRIX_ENABLED=true`
- `MATRIX_HOMESERVER_URL=https://matrix.org` (or your own HTTPS homeserver)
- `MATRIX_ACCESS_TOKEN`: access token for a dedicated NOVA bot account
- `MATRIX_ALLOWED_ROOMS`: comma-separated exact room IDs
- `MATRIX_ALLOWED_SENDERS`: comma-separated exact Matrix user IDs allowed to control NOVA
- `MATRIX_COMMAND_PREFIX=!nova` (optional)
- `MATRIX_E2EE_ENABLED=false` (required; `true` is rejected at startup until bot cross-signing and device verification are implemented)
- `MATRIX_STORAGE_DIR`: persistent directory for Matrix sync and crypto state (defaults under `STORAGE_DIR`)
- `MATRIX_NOVA_API_URL`: optional internal NOVA API URL (defaults to loopback)

Invite the bot account to a private room, then add that room ID and your Matrix user ID to the allowlists. Use a dedicated bot account, not your personal account. Back up the Matrix storage directory together with the bot access token; losing or changing the crypto store can make old encrypted room history unreadable. The bot necessarily decrypts messages in memory to process them.

**E2EE status: unavailable until cross-signing is implemented.** The current Matrix bot SDK crypto provider can encrypt/decrypt room events, but this bridge cannot bootstrap and verify the bot's cross-signing identity. Setting `MATRIX_E2EE_ENABLED=true` is therefore rejected at startup rather than presenting an incomplete setup as secure. Keep it `false`; use an invite-only private room and do not send sensitive content through the bridge until end-to-end encryption and device verification have been implemented and tested.

Matrix commands are prefixed (for example, `!nova research this topic`). Send `!nova stop` to request cancellation of the active task. Approval-required actions (phone actions, Windows file creation/app launches and message drafts) are blocked from Matrix; review and approve those inside the NOVA app. High-risk NOVA tools remain blocked by NOVA's central tool policy.


### Free Groq routing (optional)

NOVA can use Groq's free-tier GPT-OSS 120B, GPT-OSS 20B and Qwen 3.8 27B vision preview only when you explicitly set `NOVA_GROQ_FREE_ONLY_CONFIRMED=true` and configure `GROQ_API_KEY`. Keep the Groq account on its Free plan. This flag is an operator confirmation; NOVA cannot inspect the account's billing tier. If you upgrade to a paid Groq plan, set the flag back to `false`. The free plan has model-specific rate limits and may return 429; Auto mode can then fall back to local Dhīr for text-only requests. See Groq's [rate-limit documentation](https://console.groq.com/docs/rate-limits) for current model limits.
