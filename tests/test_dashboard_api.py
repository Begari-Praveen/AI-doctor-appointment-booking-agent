import os
import re
import unittest
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import AsyncMock, patch

os.environ.setdefault("ELEVENLABS_API_KEY", "dashboard-test-placeholder")
os.environ.setdefault("ELEVENLABS_VOICE_ID", "dashboard-test-placeholder")
os.environ.setdefault("GEMINI_API_KEY", "dashboard-test-placeholder")

from fastapi.testclient import TestClient

from appointments import appointment_service
from main import app, request_handler
from pipecat.transports.smallwebrtc.request_handler import (
    IceCandidate,
    SmallWebRTCPatchRequest,
)


class DashboardApiTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.client.__enter__()
        self.appointment_date = (date.today() + timedelta(days=1)).isoformat()

    def tearDown(self) -> None:
        self.client.__exit__(None, None, None)

    def test_react_dashboard_requires_build_and_serves_assets(self) -> None:
        response = self.client.get("/")
        frontend_index = Path(__file__).parent.parent / "frontend" / "dist" / "index.html"
        if frontend_index.is_file():
            self.assertEqual(response.status_code, 200)
            self.assertIn("Doctor Appointment Assistant", response.text)
            script = re.search(r'src="([^"]+\.js)"', response.text)
            self.assertIsNotNone(script)
            self.assertEqual(self.client.get(script.group(1)).status_code, 200)
        else:
            self.assertEqual(response.status_code, 503)
            self.assertIn("npm run build", response.json()["detail"])
        self.assertEqual(self.client.get("/voice").status_code, 404)

    def test_dashboard_returns_build_instructions_when_frontend_is_missing(self) -> None:
        missing_frontend = Path(__file__).parent / "missing-frontend-build"
        with patch("main.frontend_dist", missing_frontend):
            response = self.client.get("/")

        self.assertEqual(response.status_code, 503)
        self.assertIn("npm ci", response.json()["detail"])
        self.assertIn("npm run build", response.json()["detail"])

    def test_ice_candidate_patch_is_forwarded_to_pipecat(self) -> None:
        with patch.object(
            request_handler,
            "handle_patch_request",
            new_callable=AsyncMock,
        ) as handle_patch_request:
            response = self.client.patch(
                "/api/offer",
                json={
                    "pc_id": "test-peer",
                    "candidates": [
                        {
                            "candidate": "candidate:1 1 UDP 1 127.0.0.1 50000 typ host",
                            "sdp_mid": "0",
                            "sdp_mline_index": 0,
                        }
                    ],
                },
            )

        self.assertEqual(response.status_code, 200)
        handle_patch_request.assert_awaited_once()
        request = handle_patch_request.await_args.args[0]
        self.assertIsInstance(request, SmallWebRTCPatchRequest)
        self.assertEqual(request.pc_id, "test-peer")
        self.assertEqual(
            request.candidates,
            [
                IceCandidate(
                    candidate="candidate:1 1 UDP 1 127.0.0.1 50000 typ host",
                    sdp_mid="0",
                    sdp_mline_index=0,
                )
            ],
        )

    def test_doctors_endpoint_returns_real_mock_schedule_for_selected_date(self) -> None:
        response = self.client.get(
            "/api/doctors",
            params={"appointment_date": self.appointment_date},
        )
        self.assertEqual(response.status_code, 200)
        doctors = response.json()["doctors"]
        self.assertEqual(
            {doctor["name"] for doctor in doctors},
            {"Dr. Maya Shah", "Dr. Arjun Rao", "Dr. Lena Patel"},
        )
        self.assertTrue(all(doctor["specialty"] for doctor in doctors))
        self.assertTrue(all(doctor["available_time_slots"] for doctor in doctors))

    def test_appointments_endpoint_returns_active_and_cancelled_records(self) -> None:
        original = appointment_service._appointments
        records = [
            {
                "id": "test-active",
                "doctor": "Dr. Maya Shah",
                "specialty": "cardiology",
                "date": self.appointment_date,
                "time_slot": "09:00",
                "phone_number": "5550102040",
                "status": "active",
            },
            {
                "id": "test-cancelled",
                "doctor": "Dr. Arjun Rao",
                "specialty": "general practice",
                "date": self.appointment_date,
                "time_slot": "10:30",
                "phone_number": "5550102041",
                "status": "cancelled",
            },
        ]
        with patch.object(appointment_service, "_appointments", records):
            response = self.client.get("/api/appointments")
        appointment_service._appointments = original

        self.assertEqual(response.status_code, 200)
        appointments = response.json()["appointments"]
        self.assertEqual({appointment["status"] for appointment in appointments}, {"active", "cancelled"})
        self.assertIn("phone_number", appointments[0])

    def test_doctors_endpoint_rejects_invalid_date(self) -> None:
        response = self.client.get(
            "/api/doctors",
            params={"appointment_date": "not-a-date"},
        )
        self.assertEqual(response.status_code, 422)


if __name__ == "__main__":
    unittest.main()
