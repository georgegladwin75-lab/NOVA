# NOVA fixes and new features

> **Current direction (2026-12-14):** This file contains historical change notes and may describe older defaults. The active NOVA direction is a provider-neutral, server-backed general-purpose agent; the default provider order is `groq,gemini,openrouter`. Dhīr/offline model and Android native llama.cpp inference are retired from the current scope. All outbound messages and phone actions require explicit user confirmation; model flags cannot bypass it. See `HOSTING.md`, `docs/NOVA_INTELLIGENCE_ENGINE.md`, and `docs/PRODUCTION_RELEASE_CHECKLIST.md` for current guidance.

## What changed

**Security (server.js)**
- Every `/api` route now needs your access token (header `x-nova-token`). Only `/api/status` is open.
- The server refuses to start unless `NOVA_TOKEN` is set (16+ characters).
- Rate limit: 30 requests per minute for AI/voice/search routes, 120 for the rest.
- The old system prompt is unchanged. It moved to a constant (`BASE_SYSTEM_PROMPT`) so chat and agent share it.

- `GET /api/model/status` checks whether the configured local OpenAI-compatible model endpoint responds and reports model IDs when available. It does not expose credentials or prove tool calling works.
- NOVA Settings now displays local model connectivity and includes a manual **Check local model** action.
- `HOSTING.md` now documents an experimental Android phone-hosted inference route. This requires a separate OpenAI-compatible runtime on the phone and private network/VPN connectivity; native Android model execution is not yet integrated or tested.
**Agent mode (server/agent.js, server/tools.js, route `/api/agent`)**
- NOVA now defaults to a self-hosted Ollama endpoint (`http://127.0.0.1:11434/v1/chat/completions`) with `qwen2.5:7b-instruct`; this needs no AI-provider API key and does not incur per-token provider billing. Configure `NOVA_LOCAL_MODEL_URL` and `NOVA_LOCAL_MODEL` as needed. Image requests require an explicitly configured vision model (`NOVA_LOCAL_VISION_MODEL`). Cloud providers are opt-in through `NOVA_PROVIDER_ORDER` and their own credentials.
- NOVA decides for herself when to search, read pages, check weather, show cards, make files or draft messages.
- Tools: web_search (Tavily, DuckDuckGo fallback), fetch_url (blocks private addresses), get_weather (Open-Meteo),
  show_cards, draft_message, create_text_file, create_pdf, create_docx, create_xlsx, create_pptx, create_chart,
  generate_image (Pollinations, free), create_audio (your Fish Audio voice).
- Models: `qwen/qwen3.8-27b` when an image is attached, otherwise `openai/gpt-oss-120b` (falls back to 20b).
  Recovers from Groq "tool_use_failed" errors.
- The old keyword pre-search in the app is switched off (`LEGACY_PRESEARCH` in App.tsx). Offline mode is unchanged.

**Asks before sending (route `/api/approve`)**
- The AI can only create drafts. Sending happens only after you say yes by voice (or tap Send).
- NOVA reads the draft aloud, asks "Shall I send it?", and acts only on a clear yes or no (English, Malayalam, Manglish).
  Anything unclear, silence or noise = not sent. "Change ..." cancels the draft and writes a new one.
- Email sends from the server if SMTP_* is set, otherwise opens your mail app. SMS and WhatsApp open the app
  with the text filled in and you press Send there.

**App (src/)**
- Result cards, file downloads/previews/audio player and draft cards inside messages (components/MessageExtras.tsx).
- CAM button: live camera, Look sends a frame for identification; Gestures toggle (swipe = history, fist = clear,
  open palm for 1 second = listen). Needs internet the first time to load the hand model.
- Settings now has an Access token field.
- CAMERA permission added to AndroidManifest.xml.
- Removed `public/nova-safety-backups` (it was being shipped inside the app).


## Round 2: more abilities

**Phone actions (ask first, by voice)** - alarm, timer, calendar event, open an app, open the dialer.
- NOVA only proposes them. She reads the plan ("Set an alarm for 07:30. Shall I do it?") and acts only on a clear yes, or the Do it button.
- Alarms and timers are set quietly. Calendar events open your calendar form and you press Save. Calls only open the dialer.
- Apps: whatsapp, youtube, maps, chrome, gmail, calendar, clock, photos, messages, camera, settings (fixed list).
- Native code: `android/.../NovaDevicePlugin.java` (registered in MainActivity), plus SET_ALARM permission and `<queries>` in AndroidManifest.xml.
  It was compile-checked only against stand-in Android classes. If your Android build fails after this change, delete
  NovaDevicePlugin.java and its line in MainActivity.java, and send me the error.

**Email attachments** - the AI can attach files it just made to an email draft (still behind your spoken yes).
Attachments are sent when SMTP_* is configured; without SMTP your mail app opens and you attach from the download link.

**Saved files** - generated files are kept for FILE_RETENTION_DAYS (default 30) and NOVA can show them again ("find my PDF report").
STORAGE_DIR points the files and data at a persistent disk.

**Read-only Google Calendar and Gmail** - optional. Setup in HOSTING.md, then Settings > Connect Google.
Scopes are calendar.readonly and gmail.readonly only. Email subjects/snippets and event titles she reads are sent to Groq.

**Hosting** - Dockerfile and HOSTING.md (your PC with a tunnel, or a small always-on server with a persistent disk).

## New interface (HUD)

The app screen now follows the ROSE design from your video, renamed NOVA.

- **Ring:** glowing red NOVA ring with tick marks, dotted outer ring and corner marks. It spins faster while thinking,
  pulses while listening and speaking. Tap it to talk. When results are on screen it moves to the bottom-right corner.
- **Top strip:** HISTORY, TINY, CLEAR VIEW, CAMERA, CAMERA SOURCE (pick a camera), MENU.
  TINY leaves only the ring. CLEAR VIEW wipes the card wall. HISTORY shows the full conversation.
- **Card wall:** answers appear as floating cyan-framed cards (response, text, list, steps, vertical bar charts,
  big-number stat cards, images, source links, files, drafts, phone actions). Cards flicker in one after another.
- **Camera:** with CAMERA on, the live feed fills the screen behind the cards, dimmed. LOOK sends a frame to NOVA.
- **Bottom line:** voice signal bars, MUTE (stops spoken replies), and your latest words or live transcript.
  The command line sits underneath with IMG, EN/ML, MIC and SEND.
- Server side: `show_cards` accepts a new `stat` card type and NOVA now builds 2 to 6 cards per research answer.
- Draft cards are now read-only on screen. Your server only sends the stored draft (it ignores edits), so editable
  boxes would have been misleading.
- Files: `src/hud.css`, `src/components/NovaRing.tsx`, and edits to App.tsx, MessageExtras.tsx, CameraPanel.tsx,
  agentActions.ts, main.tsx, server/tools.js, server/agent.js.
- After unzipping run `npm run build` and `npx cap sync` (the GitHub workflow does this for you). The old screen's
  styles are still in style.css but are no longer used.

## Setup

1. Server: `npm install` then `npm run setup:server` (installs server/ extras: pdfkit, docx, exceljs, pptxgenjs, nodemailer, sharp).
   On a host, use build command: `npm install && npm --prefix server install`.
2. Copy `.env.example` to `.env` and set a long random NOVA_TOKEN. For no paid AI-provider tokens, install Ollama and pull `qwen2.5:7b-instruct`; the server defaults to `NOVA_PROVIDER_ORDER=ollama` and `NOVA_LOCAL_MODEL=qwen2.5:7b-instruct`. See HOSTING.md for details. GROQ_API_KEY is optional and is not needed for local Ollama inference.
3. `npm start`.
4. In the app: Settings > Access token > paste the same NOVA_TOKEN > Save.
5. package-lock.json is untouched on purpose (server extras live in server/package.json), so `npm ci` in CI still works.

## Test it
- "What is the weather in Kochi?" (weather tool + card)
- "Research the best budget phones and make an Excel comparison and a bar chart."
- "Make a 5 slide presentation about solar panels."
- "Email test@example.com saying hello." (she reads it and asks; say no first and check nothing is sent)
- Tap CAM, hold up an object, tap Look.
- "Set an alarm for 7 tomorrow called Gym." / "Start a 10 minute timer." (she asks first)
- "Make a PDF summary of solar panels and email it to test@example.com." (needs SMTP for the attachment)
- "Find my PDF report."
- After connecting Google: "What's on my calendar tomorrow?"

## Not done, and why
- **Streaming replies.** It changes the core send flow in App.tsx. Better added after you have tested everything above on a phone.
- **"Hey Nova" with the screen locked.** Your app deliberately stops the wake word whenever it is in the background. Making it work
  would need a foreground service plus a way to bring NOVA to the screen from the background, which Android restricts. That needs
  real-device experiments, so I did not change your working wake-word code.
- **SQLite database.** Saved files use the file system and a retention window. A database only matters once you store far more.
- **Real-phone testing.** Server tests with a fake Groq: 42 checks pass. TypeScript compared with your original: no new errors.
  Nothing was built with the Android SDK or run against live Groq, Tavily or Google.
- SMS and WhatsApp still open the app and need one tap on its Send button (Android does not allow silent sending).
