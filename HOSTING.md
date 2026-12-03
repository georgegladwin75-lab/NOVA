# Keeping NOVA's server online

The server must stay on, and it needs a disk that is not erased, because it stores the files NOVA makes
(for FILE_RETENTION_DAYS, default 30) and your Google sign-in.

## Option A: your own PC, free
1. `npm install`, `npm run setup:server`, fill `.env`, `npm start`.
2. `cloudflared tunnel --url http://localhost:3001` gives a temporary https address.
3. Put that address in your app build as VITE_API_BASE_URL. The address changes each time you restart a quick tunnel;
   a named Cloudflare tunnel (free account) keeps a fixed address.
Your PC must stay on.

## Option B: a small always-on server (VPS) or a container host
Use the included Dockerfile:
```
docker build -t nova-server .
docker run -d --restart unless-stopped -p 3001:3001 -v nova-data:/data --env-file .env nova-server
```
Put HTTPS in front (Caddy or the host's built-in https). The `nova-data` volume keeps files and Google sign-in.
Hosts with persistent disks (Fly.io volumes, a VPS, Render paid disks) work. Hosts that erase the disk on restart will
lose generated files and the Google connection. Check each host's current pricing and free-tier terms.

## Zero-paid-token AI inference (self-hosted Ollama)

NOVA can run without an AI-provider API key by using Ollama on the same machine as the NOVA server.
This avoids per-token provider billing; it does not make compute or electricity free.

1. Install Ollama on the machine that runs NOVA's server: https://ollama.com/download
2. Pull a tool-capable model, for example: `ollama pull qwen2.5:7b-instruct`.
3. Confirm Ollama is listening locally on `http://127.0.0.1:11434`.
4. Set these server environment variables:

```env
NOVA_PROVIDER_ORDER=ollama
NOVA_CHAT_PROVIDER=ollama
NOVA_LOCAL_MODEL=qwen2.5:7b-instruct
NOVA_LOCAL_MODEL_URL=http://127.0.0.1:11434/v1/chat/completions
```

`NOVA_LOCAL_MODEL_KEY` is optional and normally left empty. The default provider order is now `ollama`, so NOVA does not silently fall back to a metered cloud provider. To opt into a provider fallback, explicitly list it in `NOVA_PROVIDER_ORDER` and configure its credentials.

If NOVA runs inside Docker while Ollama runs on the host machine, `127.0.0.1` points to the container, not the host. Use the host gateway address (often `host.docker.internal` where supported) or a private LAN address, and restrict access with a firewall. For a separate Ollama machine on your private LAN, set `NOVA_LOCAL_MODEL_URL` to its private address and firewall it so only the NOVA server can reach it. Do not expose Ollama's port directly to the public internet. For a remote home server, use a private VPN such as Tailscale rather than opening port 11434 publicly.

The model must support OpenAI-compatible chat completions and tool calling for full agent functionality. Vision requests additionally require a vision-capable model configured with `NOVA_LOCAL_VISION_MODEL`; a text-only model cannot inspect images. Smaller models may make more tool-selection mistakes than hosted frontier models.

If NOVA is hosted in a cloud container and Ollama runs on your home PC, the home PC must remain powered on and reachable over the private network. The phone does not need to run the model itself.

## Using an Android phone as the local model host (experimental)

NOVA's server can connect to an OpenAI-compatible inference server running on an Android phone. This is a way to avoid provider API billing, but it is not yet a native NOVA on-device runtime: the phone must run a separate inference server and remain awake/reachable while requests are processed.

For a Realme GT 6 with 16 GB RAM, start with a small quantized instruct model (for example, a 3B-class Q4 model) and measure memory use, speed and temperature before attempting a 7B model. A 7B Q4 model may fit in memory in some conditions, but Android, the NOVA app and background services also need RAM; performance and thermal throttling are not guaranteed.

The inference server must expose OpenAI-compatible endpoints, including `POST /v1/chat/completions` and preferably `GET /v1/models`, and support tool/function calling for full NOVA agent mode. Configure the server to require an API key, then set:

```env
NOVA_CHAT_PROVIDER=ollama
NOVA_PROVIDER_ORDER=ollama
NOVA_LOCAL_MODEL_URL=http://PHONE_PRIVATE_IP:PORT/v1/chat/completions
NOVA_LOCAL_MODEL_KEY=YOUR_LOCAL_SERVER_KEY
NOVA_LOCAL_MODEL=YOUR_MODEL_ALIAS
```

Despite the provider name `ollama`, the endpoint can be another OpenAI-compatible local runtime such as llama.cpp server. Replace the example IP, port, key and model alias with the values from the phone's inference server. The phone and NOVA backend must be able to reach each other over the same private network or a private VPN. A cloud-hosted backend cannot reach a phone's private LAN address directly. Do not expose the inference port to the public internet; use a private VPN and authentication.

Check connectivity with the authenticated `GET /api/model/status` endpoint. It reports reachability and any model IDs returned by the local server; it does not prove tool calling works. Test an actual NOVA agent request before relying on it. Image input needs a separate vision-capable model and is not enabled by this text-model setup.

This phone-hosted route is experimental. It has not yet been tested on the Realme GT 6, and this repository does not yet include an Android-native inference runtime or a downloadable model.

## Settings that matter
- `NOVA_TOKEN` must be set on the server and entered in the app (Settings > Access token).
- `STORAGE_DIR` is where files and data live (Docker image sets /data).
- `FILE_RETENTION_DAYS` how long generated files are kept.
- Behind a proxy, requests may all appear to come from one address, which shares the rate limit. That is safe, just stricter.

## Google (optional, read-only calendar and Gmail)
1. Google Cloud Console: create a project, enable the Google Calendar API and the Gmail API.
2. OAuth consent screen: add yourself as a test user (keep it in Testing mode for personal use).
3. Credentials: create an OAuth client ID of type Web application. Authorised redirect URI:
   `https://YOUR-SERVER/oauth/google/callback`
4. Put GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_REDIRECT_URI (the same address) in `.env`, restart.
5. In the app: Settings > Connect Google > sign in > Refresh.
NOVA gets read-only access. She can never send mail or change events. Anything she reads (email subjects and snippets,
event titles) is sent to the AI service you use (Groq), so only connect it if you are comfortable with that.
In Testing mode Google expires the sign-in after 7 days; reconnect when asked.

## No home server? Options for staying online (checked November 2026)
- **Render free:** easy and no card, but free services sleep after 15 minutes, cannot keep a disk and lose files on restart. Good for testing only.
- **Google Cloud or Oracle free VM:** always on and free, but need a payment card and more setup. Free allowances change.
- **Small paid server (for example Hetzner, about 5 to 6 euros a month):** the most reliable choice for daily use.
Hosts that give you an https address need no tunnel. On your own VPS use Caddy or Cloudflare Tunnel for HTTPS.
Always set `NOVA_TRUST_PROXY=true` behind a proxy, set `STORAGE_DIR` to a persistent disk, and read `SECURITY.md`.
