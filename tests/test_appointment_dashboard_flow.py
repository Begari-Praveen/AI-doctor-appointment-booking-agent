import asyncio
import unittest
from datetime import date, timedelta

from fastapi.testclient import TestClient

from appointments import MOCK_TIME_SLOTS, appointment_service
from main import app


class AppointmentDashboardFlowTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)
        self.client.__enter__()
        self.appointment_date = (date.today() + timedelta(days=1)).isoformat()
        self.original_appointments = appointment_service._appointments
        self.original_pending_bookings = appointment_service._pending_bookings
        self.original_pending_cancellations = appointment_service._pending_cancellations
        appointment_service._appointments = []
        appointment_service._pending_bookings = {}
        appointment_service._pending_cancellations = {}

    def tearDown(self) -> None:
        appointment_service._appointments = self.original_appointments
        appointment_service._pending_bookings = self.original_pending_bookings
        appointment_service._pending_cancellations = self.original_pending_cancellations
        self.client.__exit__(None, None, None)

    def run_async(self, awaitable):
        return asyncio.run(awaitable)

    def test_confirmed_booking_and_cancellation_refresh_dashboard_data(self) -> None:
        slot = MOCK_TIME_SLOTS[0]
        phone_number = "5550102040"

        schedule = self.client.get(
            "/api/doctors",
            params={"appointment_date": self.appointment_date},
        )
        self.assertEqual(schedule.status_code, 200)
        doctor = next(
            item
            for item in schedule.json()["doctors"]
            if item["name"] == "Dr. Maya Shah"
        )
        self.assertIn(slot, doctor["available_time_slots"])

        proposal = self.run_async(
            appointment_service.book_appointment(
                "Dr. Maya Shah",
                self.appointment_date,
                slot,
                phone_number,
                confirmed=False,
            )
        )
        self.assertEqual(proposal["status"], "confirmation_required")
        for expected_detail in ("Dr. Maya Shah", self.appointment_date, slot, phone_number):
            self.assertIn(expected_detail, proposal["message"])
        self.assertEqual(self.client.get("/api/appointments").json()["appointments"], [])

        booking = self.run_async(
            appointment_service.book_appointment(
                "Dr. Maya Shah",
                self.appointment_date,
                slot,
                phone_number,
                confirmed=True,
            )
        )
        self.assertEqual(booking["status"], "booked")
        booked = self.client.get("/api/appointments").json()["appointments"]
        self.assertEqual(len(booked), 1)
        self.assertEqual(booked[0]["status"], "active")
        self.assertEqual(booked[0]["phone_number"], phone_number)

        cancellation_proposal = self.run_async(
            appointment_service.cancel_appointment(phone_number, confirmed=False)
        )
        self.assertEqual(cancellation_proposal["status"], "confirmation_required")
        for expected_detail in ("Dr. Maya Shah", self.appointment_date, slot, phone_number):
            self.assertIn(expected_detail, cancellation_proposal["message"])
        self.assertEqual(
            self.client.get("/api/appointments").json()["appointments"][0]["status"],
            "active",
        )

        cancellation = self.run_async(
            appointment_service.cancel_appointment(phone_number, confirmed=True)
        )
        self.assertEqual(cancellation["status"], "cancelled")
        updated = self.client.get("/api/appointments").json()["appointments"]
        self.assertEqual(len(updated), 1)
        self.assertEqual(updated[0]["status"], "cancelled")

        refreshed_schedule = self.client.get(
            "/api/doctors",
            params={"appointment_date": self.appointment_date},
        )
        doctor_after_cancellation = next(
            item
            for item in refreshed_schedule.json()["doctors"]
            if item["name"] == "Dr. Maya Shah"
        )
        self.assertIn(slot, doctor_after_cancellation["available_time_slots"])

    def test_invalid_offer_and_missing_availability_date_are_rejected(self) -> None:
        self.assertEqual(self.client.get("/api/doctors").status_code, 422)
        invalid_offer = self.client.post("/api/offer", json={})
        self.assertEqual(invalid_offer.status_code, 422)


if __name__ == "__main__":
    unittest.main()
