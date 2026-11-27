# Runtime Validation Report

**Generated:** 2026-11-27T13:27:50+05:30  
**Target:** `C:\Users\praveen\OneDrive\Desktop\NovaxAI`

## Summary

| Component | Status | Evidence |
|---|---|---|
| FastAPI startup | PASS | Restarted the verified project Uvicorn process on `127.0.0.1:8000`; `/health` returned HTTP 200. |
| Doctor and appointment APIs | PASS | `/api/doctors?appointment_date=2026-11-28` and `/api/appointments` returned HTTP 200 in the earlier run; `/api/doctors` returned HTTP 200 after restart. |
| Python tests | PASS | 19 tests passed, 0 failed, exit code 0. |
| React production build | PASS | `npm run build` completed successfully after the signaling change. |
| Dashboard browser UI | PASS | Dashboard rendered from ports 8000 and 5173; doctor names, specialties, and slots loaded from the backend. |
| Microphone permission probe | NOT TESTED | The available browser environment denied microphone access (`NotAllowedError`); no audio was sent. |
| Appointment tool service flow | PASS | Automated tests cover availability, spoken-phone normalization, read-back/confirmation guards, booking, cancellation, and API read-back. |
| Browser WebRTC signaling setup | NOT TESTED | The client now submits the offer without waiting for ICE gathering and forwards candidates through `PATCH /api/offer`. The live PATCH route rejected an unknown peer with HTTP 404 as expected; no real peer session was made. |
| Complete browser voice flow | NOT TESTED | No microphone-enabled WebRTC session or provider request was made; real speech, response, transcript, and audible reply were not exercised. |
| Current ElevenLabs TTS permission | NOT TESTED | No provider call was repeated. A previous actual attempt was rejected with policy code 1008 for missing `text_to_speech` permission. |

**Overall:** PARTIAL — application startup, dashboard, API, appointment service checks, and automated signaling-route coverage pass. The ICE-waiting failure was corrected in the client and a Pipecat-compatible PATCH route was added, but browser signaling after that fix and the assignment's complete browser audio flow remain unverified. Do not claim the project is fully complete or ready for the live booking demonstration.

## Changes and security checks

- Removed the legacy `/voice` route and duplicate static dashboard/voice pages.
- FastAPI now returns HTTP 503 with build instructions when the React production build is absent.
- Displayed appointment slots are now informational; the UI no longer implies a selected slot is passed into a voice call.
- Replaced the inaccurate privacy claim with an in-memory demo notice and a warning not to expose the unauthenticated API publicly.
- Fixed the client-side ICE timeout path by submitting the SDP offer immediately and forwarding subsequent ICE candidates to Pipecat 1.17.0's `PATCH /api/offer` handler.
- `requirements.txt` was not changed. `pip check` reported no broken requirements.
- `.gitignore` was checked for `.env`, `.venv/`, `frontend/node_modules/`, and `frontend/dist/`; all are ignored.
- `.env.example` contains placeholders only. A source/config scan (excluding `.env`) found no credential-shaped strings.
- Existing project files are untracked under the parent `C:\Users\praveen` Git root; no files were staged or committed.

## Test evidence

### Backend tests

```cmd
.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Result: **19 passed, 0 failed, exit code 0**. Coverage includes API startup/routes, missing frontend build handling, availability, appointment confirmation/phone handling, cancellation, slot reopening, tool schemas, transcript-forwarder unit behavior, and forwarding an ICE candidate through the PATCH route. The transcript-forwarder and PATCH-route tests use mocks; they are not real WebRTC tests.

### Frontend build

```cmd
cd /d "C:\path\to\NovaxAI\frontend"
npm run build
```

Result: Vite build succeeded. Existing `node_modules` was used; no dependency manifest changed.

### Running backend/browser checks

- `http://127.0.0.1:8000/` served the current React dashboard, not the previous stale response.
- `GET /health`, `GET /api/doctors?appointment_date=2026-11-28`, and `GET /api/appointments` each returned HTTP 200.
- Browser verified Overview and Doctors views, real API doctor/slot display, Voice Assistant controls, and an empty transcript before any call.
- The available browser environment denied microphone access (`NotAllowedError`), so no browser voice call was attempted after the fix.
- The earlier client showed an ICE-gathering timeout before `POST /api/offer`. The client now posts the offer immediately; after restart, live checks returned HTTP 200 for `/health`, `/api/doctors`, and `/`. A PATCH with a nonexistent peer returned HTTP 404, confirming the new handler is active and rejects unknown sessions. This did not test a real ICE exchange.
- The appointment tests do not exercise Gemini tool-calling through an actual conversation.

### Provider and voice limitations

- Installed Pipecat version: **1.17.0**. Prior pipeline construction/import checks succeeded; this cleanup did not alter the pipeline.
- Earlier logs recorded ElevenLabs STT and Gemini component-level activity, and a TTS authorization rejection. Those observations do not constitute a complete browser voice test.
- The current credential's TTS permission has not been rechecked. The earlier `1008` rejection indicates the key then used lacked `text_to_speech`; source code cannot grant that permission.
- No live provider session was started in this validation because it could consume external API quota.

## Remaining blockers

1. Configure an ElevenLabs credential with the required TTS permission, without placing it in source control.
2. Grant microphone permission in the target browser and verify the full offer/ICE exchange completes over the target network.
3. Configure an ElevenLabs API key with `text_to_speech` permission, then run a live call and confirm speech, STT transcript, Gemini response/tool call, generated TTS, and audible playback.
4. Perform and record a spoken booking with phone-number read-back and explicit confirmation, then verify the appointment dashboard refreshes.

## Verdict

```text
startup: PASS — current FastAPI server on 127.0.0.1:8000; /health returned 200
integration: PASS — exit_code: 0; 19 passed, 0 failed; Python tests, API checks, and frontend production build passed
browser: PASS — React dashboard and backend doctor data rendered
signaling: NOT TESTED — immediate-offer/trickle-ICE fix applied; no microphone-enabled peer session
voice-e2e: NOT TESTED — no call or provider request; real speech, transcript, TTS, and playback unverified
booking-demo: NOT READY — no successful spoken browser booking has been demonstrated
```
