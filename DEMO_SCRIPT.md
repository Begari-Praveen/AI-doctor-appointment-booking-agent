# Three-minute demo plan

This plan uses only actions verified by the latest test run. **Do not present a simulated conversation as a live voice session.** The previous client timed out while gathering ICE before submitting its offer; the client now submits immediately and trickles candidates, but no real browser connection has been tested after this change. The available browser environment denied microphone permission. An earlier ElevenLabs TTS request was rejected because the configured key lacked `text_to_speech` permission.

## 0:00–0:20 — Introduce the project

- Show the React dashboard and its Overview, Doctors, Voice Assistant, and Appointments navigation.
- State that the dashboard is connected to the local FastAPI backend.

## 0:20–0:50 — Show doctor availability

- Open Doctors, choose a future date, and show the doctor names, specialties, and slots returned by the API.
- This is a real backend response verified by HTTP and browser checks; explain that the roster/slots are mock data.

## 0:50–1:40 — Show the booking test evidence

- In a terminal, run:

  ```cmd
  .venv\Scripts\python.exe -m unittest discover -s tests -p test_appointment_dashboard_flow.py -v
  ```

- Point out that the automated test checks the confirmation/read-back response first, confirms no appointment is stored before confirmation, then verifies an explicitly confirmed booking appears in the appointments API.
- Describe this as a service/API test, **not** a spoken browser booking.

## 1:40–2:15 — Show cancellation test evidence

- Use the same test output to show that cancellation also requires a pending confirmation, the record remains active before confirmation, and it is reported as cancelled afterward.
- Explain that the test verifies the slot becomes available again.

## 2:15–2:40 — Show the appointments dashboard

- Open Appointments and show the status table backed by `/api/appointments`.
- If the store is empty in the demo run, leave it empty; do not add sample/fake records just for the recording.
- Explain that the test verifies API record/status changes; no successful live voice-triggered dashboard refresh is claimed.

## 2:40–3:00 — Explain stack and limitations

- Briefly explain React/Vite, FastAPI, Pipecat SmallWebRTC, ElevenLabs STT/TTS, Gemini, and the appointment tools.
- Clearly disclose that live voice is not yet demonstrated. Microphone access, real ICE exchange, speech-to-response, and TTS playback remain unverified; disclose the previous TTS permission rejection.

## Optional pre-recording gate

Only replace the test-evidence segments with a voice booking/cancellation demonstration after a real browser run confirms all of the following: microphone capture, user transcript, Gemini response, explicit confirmation handling, updated dashboard records, and audible ElevenLabs TTS response.
