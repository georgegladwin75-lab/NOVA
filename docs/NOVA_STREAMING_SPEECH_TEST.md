# NOVA streaming + speech device checklist

Short manual pass for the behaviour automated tests cannot hear: live streaming text, speech that starts before the reply finishes, and speech across tool rounds. Run it on the real phone against the real model.

## Before you start

- Backend running (`npm start`) with a streaming provider: `NOVA_CHAT_PROVIDER=groq` and `GROQ_API_KEY` set, or another OpenAI-compatible SSE endpoint.
- App: Settings → **NOVA server URL** saved and reachable from the phone; mode set to **NOVA Server** (not **This Phone**).
- Media volume up, **Mute** off, phone online.

## Checks

| # | Do this | Expect |
|---|---------|--------|
| 1 | Ask a short question ("Say hello in one sentence"). | Text appears word by word, and speech starts on the first sentence — not after the whole reply. |
| 2 | Ask something that needs a tool round (live search or a research question). | The live text card clears when the next round starts, the header shows `NOVA // PROCESSING`, then fresh text streams in. Speech is not cut off mid-sentence at the hand-off. |
| 3 | Ask for a long answer ("Explain five differences between X and Y"). | The whole answer is spoken once. After a tool round the beginning is not repeated. |
| 4 | Tap **Mute** while NOVA is speaking. | Speech stops immediately; streaming text keeps updating. Unmute and the next reply speaks again. |
| 5 | Stop/cancel while NOVA is speaking. | No further speech plays after the stop. |
| 6 | Remove or invalidate `FISH_AUDIO_API_KEY` on the server and repeat check 1. | Speech falls back to the device voice; the reply still streams. |

## Record

- Phone model / Android version:
- Provider and model:
- Date:
- Failing checks (with what you heard or saw):

## Known limits

- Streaming exists only in **NOVA Server** mode. **This Phone** (on-device model) replies arrive complete, without live text or streaming speech.
- The live text card is polled every 500 ms, so it can trail the provider by up to half a second.
