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

## Timing logs

Both sides print one line per measurement, so keep `adb logcat` running during checks 1 and 3. The app and the server use the same prefix.

- Server (`npm start` terminal): `[NOVA TTS] synthesized 812ms · chars=142 · bytes=78624` and, on failure, `[NOVA TTS] failed 20001ms: Fish Audio request timed out`.
- App (`adb logcat | grep -i "NOVA TTS"`): `[NOVA TTS] synthesized 640ms · chars=38 · bytes=21044` per sentence download, and `[NOVA TTS] first-audio 940ms` once per reply, measured from the first audio request to the first audible sound.

Note both numbers for check 1 so a later change can be compared against them.

## Record

- Phone model / Android version:
- Provider and model:
- Date:
- Failing checks (with what you heard or saw):

## Known limits

- Streaming exists only in **NOVA Server** mode. **This Phone** (on-device model) replies arrive complete, without live text or streaming speech.
- The live text card is polled every 500 ms, so it can trail the provider by up to half a second.
