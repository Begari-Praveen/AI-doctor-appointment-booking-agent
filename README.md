# AI Doctor Appointment Voice Assistant

NovaxAI is a demonstration application that combines a React dashboard, a FastAPI backend, and a Pipecat browser-audio pipeline for doctor availability and appointment conversations.

> **Current validation status:** The backend suite (19 tests), frontend production build, refreshed FastAPI routes, and dashboard data loading pass. The WebRTC client now submits its offer immediately and trickles ICE candidates, but a real browser voice call has not been re-tested; the available browser environment denied microphone access. An earlier ElevenLabs TTS connection was rejected because the configured API key lacked `text_to_speech` permission. See [Known limitations](#known-limitations) before recording a voice demo.

## Features

- React dashboard with Overview, Doctors, Voice Assistant, and Appointments views.
- Doctor schedules and mock time slots served by the FastAPI backend.
- Appointment listing with active/cancelled status and caller phone number.
- Pipecat 1.17.0 pipeline wiring for SmallWebRTC, ElevenLabs Realtime STT, Google Gemini, and ElevenLabs TTS.
- Appointment availability, booking, and cancellation tools with explicit confirmation checks.
- Transcript forwarding to the browser over the WebRTC data channel.
- In-memory demo appointment store; no database is configured.

## Technology stack

| Area | Technology |
|---|---|
| Frontend | React 18, Vite 6, Tailwind CSS 4, Lucide React |
| Backend | Python 3.11+, FastAPI, Uvicorn |
| Voice orchestration | Pipecat AI 1.17.0 |
| Speech recognition | ElevenLabs Realtime STT |
| Language model | Google Gemini through Pipecat `GoogleLLMService` |
| Speech generation | ElevenLabs TTS |
| Browser audio/signaling | Pipecat SmallWebRTC, WebRTC |
| Appointment data | In-memory Python service with mock doctors/slots |

## Architecture

```text
React dashboard (Vite in development)
  ├── REST requests ──> FastAPI
  │                       ├── doctor availability
  │                       ├── appointment list
  │                       └── WebRTC offer/close signaling
  └── WebRTC audio + transcript data channel
                          │
                          v
                 SmallWebRTC transport
                          │
                          v
                 ElevenLabs Realtime STT
                          │ recognized text
                          v
                    Gemini LLM
                    ├── availability tool
                    ├── booking tool
                    └── cancellation tool
                          │ response text
                          v
                   ElevenLabs TTS
                          │ generated audio
                          v
                 SmallWebRTC transport
                          │
                          v
                  Browser speakers
```

### Voice pipeline

1. The dashboard requests microphone access and creates a browser `RTCPeerConnection`.
2. The browser sends its SDP offer to `POST /api/offer` without waiting for ICE gathering to finish. New ICE candidates are forwarded to Pipecat 1.17 through `PATCH /api/offer`; the browser does not wait on a candidate-gathering timeout before opening a voice session.
3. SmallWebRTC supplies incoming audio frames to the Pipecat pipeline.
4. ElevenLabs Realtime STT transcribes caller speech; the final transcript is also forwarded to the browser data channel.
5. The user context aggregator passes text to Gemini. Gemini can call the registered appointment tools and asks for explicit confirmation before booking or cancellation.
6. Assistant response text is forwarded to the transcript channel and passed to ElevenLabs TTS.
7. SmallWebRTC returns generated audio to the browser. `POST /api/close` ends a session.

Provider services need working credentials and network access. Pipeline construction alone does not establish that provider requests or browser playback will succeed.

## Project structure

```text
NovaxAI/
├── appointments.py                 # Mock doctor directory, appointment store, tool handlers
├── main.py                         # FastAPI routes and WebRTC session lifecycle
├── pipeline.py                     # Pipecat STT → Gemini/tools → TTS pipeline
├── requirements.txt
├── .env.example
├── .gitignore
├── runtime-validation-report.md    # Results and limitations from the latest validation
├── frontend/
│   ├── index.html
│   ├── package.json
│   ├── package-lock.json
│   ├── vite.config.js
│   └── src/
│       ├── App.jsx
│       ├── index.css
│       └── main.jsx
└── tests/
    ├── test_appointment_dashboard_flow.py
    ├── test_appointments.py
    ├── test_dashboard_api.py
    └── test_transcript_forwarder.py
```

Generated files such as `frontend/node_modules/`, `frontend/dist/`, Python bytecode, and `.env` are excluded from Git.

## Prerequisites

- Windows 10/11.
- Python 3.11 or newer (the project was tested with Python 3.13.5).
- Node.js 22 LTS and npm (tested with Node.js 22.19.0 and npm 10.9.3).
- A browser with WebRTC and microphone support. Browser microphone APIs generally require `localhost` or a secure context.
- Gemini and ElevenLabs credentials for provider calls. Ensure the ElevenLabs key has the permissions required by the configured STT/TTS services.

No database, Docker, or separate signaling service is required for the current in-memory demo.

## Environment setup

From Command Prompt:

```cmd
cd /d "C:\path\to\NovaxAI"
if not exist .env copy .env.example .env
notepad .env
```

Set these variables in the local `.env` file:

```dotenv
GEMINI_API_KEY=your_real_gemini_api_key
ELEVENLABS_API_KEY=your_real_elevenlabs_api_key
ELEVENLABS_VOICE_ID=your_elevenlabs_voice_id
```

The values above describe the required format only. Obtain credentials from their providers; do not commit `.env`, paste credentials into source code, or share them in logs. The committed `.env.example` contains placeholders only.

## Run the backend

Open a Command Prompt:

```cmd
cd /d "C:\path\to\NovaxAI"
py -3.13 -m venv .venv
.venv\Scripts\activate
python -m pip install --upgrade pip
pip install -r requirements.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Use an installed Python 3.11+ launcher selector instead of `-3.13` if necessary. Check backend readiness at [http://127.0.0.1:8000/health](http://127.0.0.1:8000/health).

### Backend routes

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/` | Built React dashboard; returns `503` with build instructions if the frontend is missing |
| `GET` | `/health` | Backend readiness |
| `GET` | `/api/doctors?appointment_date=YYYY-MM-DD` | Doctors and available slots for a valid current/future date |
| `GET` | `/api/appointments` | Active and cancelled appointment records |
| `POST` | `/api/offer` | WebRTC SDP offer and voice session creation |
| `POST` | `/api/close` | Voice session cleanup |

## Run the React frontend

With the backend running on port 8000, open another Command Prompt:

```cmd
cd /d "C:\path\to\NovaxAI\frontend"
npm ci
npm run dev
```

Open [http://127.0.0.1:5173/](http://127.0.0.1:5173/). Vite proxies `/api` and `/health` to `http://127.0.0.1:8000`. If the backend uses another local port, configure it before starting Vite:

```cmd
set VITE_BACKEND_ORIGIN=http://127.0.0.1:8002
npm run dev
```

## Production-style local serving

Build the frontend **before** starting FastAPI so the app mounts the built static assets:

```cmd
cd /d "C:\path\to\NovaxAI\frontend"
npm ci
npm run build
cd /d "C:\path\to\NovaxAI"
.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

Then open [http://127.0.0.1:8000/](http://127.0.0.1:8000/). After rebuilding frontend assets, restart FastAPI so it detects the generated assets directory.

## Using the application

1. Open Overview to see actual counts derived from the current backend store.
2. On Doctors, choose a date to view the returned availability. Slots are informational; mention the doctor, date, and time during a voice call.
3. Open Voice Assistant and select **Start call**. Grant microphone permission when prompted. Select **End call** to stop the session.
4. The transcript view is populated only by messages received from the pipeline; it does not generate sample conversation content.
5. Appointments displays records returned from `/api/appointments`. It includes active and cancelled records. The dashboard refreshes its backend data periodically and after assistant response completion.

The dashboard offers availability display and voice-session controls. It does not expose separate booking/cancellation form buttons; the configured booking workflows are tool-driven and intended to be requested through a voice conversation.

## Appointment booking and cancellation workflow

The appointment service stores demo appointments in memory. Its registered tools are:

- `check_doctor_availability`: finds mock doctors by name or specialty and returns open slots for a valid date.
- `book_appointment`: validates the doctor, date, slot, and phone number; first returns a read-back/confirmation request. Booking only proceeds after a matching pending proposal receives explicit confirmation and the slot remains open.
- `cancel_appointment`: locates active appointments by phone number and reads back the matching appointment before asking for confirmation. Cancellation only proceeds after confirmation.

Automated tests exercise availability, confirmation guards, booking, cancellation, API read-back, duplicate-slot rejection, and slot reopening. They do **not** prove that Gemini will always collect details correctly in live speech or that a full voice interaction succeeds.

## Known limitations

- **Live voice is not fully validated.** The available browser environment denied microphone access, so no speech was sent through the Pipecat session. No successful complete browser speech-to-audible-response session has been demonstrated.
- **WebRTC setup needs a real call check.** The previous browser implementation waited for ICE gathering to finish and timed out before sending an offer. Signaling now sends the offer immediately and forwards later candidates using Pipecat's patch route; automated route coverage passes, but the full connection still needs verification in a browser with microphone permission.
- **TTS permission issue:** a previous provider attempt was rejected because the configured ElevenLabs API key lacked `text_to_speech` permission. A key with the required permission is necessary to validate audible output.
- **In-memory appointments:** records and pending confirmations are lost when the process restarts. This is demonstration storage, not durable production persistence.
- **No authentication:** the appointment API returns caller phone numbers. Keep the server bound to `127.0.0.1`; do not expose this demo to a public or shared network.
- **Mock doctors and slots:** the listed providers and fixed daily time slots are sample service data, not a real clinic schedule.
- **Single-process state:** multiple backend workers would have separate in-memory appointment stores and session state.
- **Port conflicts:** ensure the intended backend is listening on port `8000`. If it is occupied, identify the process before stopping it or configure Vite to use a different local port.
- No production authentication, durable database, deployment configuration, or real clinic integrations are included.

## Automated verification

From the project root:

```cmd
.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Build the frontend from its directory:

```cmd
cd /d "C:\path\to\NovaxAI\frontend"
npm ci
npm run build
```

Latest recorded validation: **17 Python tests passed**, frontend production build passed, API/browser dashboard checks passed, but complete live voice remains unverified. See [runtime-validation-report.md](./runtime-validation-report.md) for the detailed evidence and gaps.
"# AI-doctor-appointment-booking-agent-Pipecat-ElevenLabs-" 
