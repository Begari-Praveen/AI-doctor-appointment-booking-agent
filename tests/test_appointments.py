import asyncio
import unittest
from datetime import date, timedelta

from appointments import AppointmentService, MOCK_TIME_SLOTS, create_appointment_tools


class AppointmentServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.service = AppointmentService()
        self.appointment_date = (date.today() + timedelta(days=1)).isoformat()
        self.phone_number = "555-010-2040"

    def run_async(self, awaitable):
        return asyncio.run(awaitable)

    def book(self, *, confirmed: bool = False, time_slot: str = MOCK_TIME_SLOTS[0]):
        return self.run_async(
            self.service.book_appointment(
                "Dr. Maya Shah",
                self.appointment_date,
                time_slot,
                self.phone_number,
                confirmed,
            )
        )

    def test_check_availability_by_specialty(self) -> None:
        result = self.run_async(
            self.service.check_doctor_availability("cardiology", self.appointment_date)
        )
        self.assertEqual(result["status"], "available")
        self.assertEqual(result["doctors"][0]["doctor"], "Dr. Maya Shah")
        self.assertTrue(result["doctors"][0]["available_time_slots"])

    def test_invalid_date_is_rejected(self) -> None:
        result = self.run_async(
            self.service.check_doctor_availability("cardiology", "not-a-date")
        )
        self.assertEqual(result["status"], "invalid_date")

    def test_spoken_phone_digits_are_accepted(self) -> None:
        result = self.run_async(
            self.service.book_appointment(
                "Dr. Maya Shah",
                self.appointment_date,
                MOCK_TIME_SLOTS[0],
                "five five five zero one zero two zero four zero",
                confirmed=False,
            )
        )
        self.assertEqual(result["status"], "confirmation_required")
        self.assertIn("five five five zero one zero two zero four zero", result["message"])

    def test_booking_requires_confirmation(self) -> None:
        result = self.book(confirmed=False)
        self.assertEqual(result["status"], "confirmation_required")
        self.assertIn(self.phone_number, result["message"])
        self.assertEqual(self.service.active_appointments(), [])

    def test_booking_confirmation_without_pending_proposal_is_rejected(self) -> None:
        result = self.book(confirmed=True)
        self.assertEqual(result["status"], "confirmation_required")
        self.assertEqual(self.service.active_appointments(), [])

    def test_confirmed_booking_prevents_duplicate_slot(self) -> None:
        self.book(confirmed=False)
        result = self.book(confirmed=True)
        self.assertEqual(result["status"], "booked")
        duplicate = self.book(confirmed=False)
        self.assertEqual(duplicate["status"], "unavailable")
        availability = self.run_async(
            self.service.check_doctor_availability("Dr. Maya Shah", self.appointment_date)
        )
        self.assertNotIn(MOCK_TIME_SLOTS[0], availability["doctors"][0]["available_time_slots"])

    def test_cancellation_requires_confirmation_and_removes_active_appointment(self) -> None:
        self.book(confirmed=False)
        self.book(confirmed=True)

        pending = self.run_async(
            self.service.cancel_appointment(self.phone_number, confirmed=False)
        )
        self.assertEqual(pending["status"], "confirmation_required")
        self.assertEqual(len(self.service.active_appointments()), 1)

        result = self.run_async(
            self.service.cancel_appointment(self.phone_number, confirmed=True)
        )
        self.assertEqual(result["status"], "cancelled")
        self.assertEqual(self.service.active_appointments(), [])

    def test_unknown_phone_number_cannot_cancel_appointment(self) -> None:
        result = self.run_async(
            self.service.cancel_appointment("555-999-8888", confirmed=True)
        )
        self.assertEqual(result["status"], "not_found")

    def test_cancellation_confirmation_without_pending_proposal_is_rejected(self) -> None:
        self.book(confirmed=False)
        self.book(confirmed=True)
        result = self.run_async(
            self.service.cancel_appointment(self.phone_number, confirmed=True)
        )
        self.assertEqual(result["status"], "confirmation_required")
        self.assertEqual(len(self.service.active_appointments()), 1)

    def test_tool_schemas_have_handlers_for_all_three_functions(self) -> None:
        tools = create_appointment_tools()
        self.assertEqual(
            [tool.name for tool in tools],
            [
                "check_doctor_availability",
                "book_appointment",
                "cancel_appointment",
            ],
        )
        self.assertTrue(all(tool.handler is not None for tool in tools))


if __name__ == "__main__":
    unittest.main()
