from __future__ import annotations

import re
import uuid
from datetime import date
from typing import Any

from pipecat.adapters.llm.schemas.function_schema import FunctionSchema
from pipecat.services.llm_service import FunctionCallParams


DOCTORS = (
    {"name": "Dr. Maya Shah", "specialty": "cardiology"},
    {"name": "Dr. Arjun Rao", "specialty": "general practice"},
    {"name": "Dr. Lena Patel", "specialty": "dermatology"},
)
MOCK_TIME_SLOTS = ("09:00", "10:30", "14:00", "15:30")
SPOKEN_DIGITS = {
    "oh": "0",
    "zero": "0",
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
}


def _phone_digits(phone_number: str) -> str:
    normalized = re.sub(
        r"\b(?:oh|zero|one|two|three|four|five|six|seven|eight|nine)\b",
        lambda match: SPOKEN_DIGITS[match.group(0)],
        phone_number.casefold(),
    )
    return re.sub(r"\D", "", normalized)


class AppointmentService:
    """In-memory mock doctor schedule and appointment records."""

    def __init__(self) -> None:
        self._appointments: list[dict[str, str]] = []
        self._pending_bookings: dict[str, tuple[str, str, str]] = {}
        self._pending_cancellations: dict[str, str] = {}

    @staticmethod
    def _validated_date(appointment_date: str) -> date | None:
        try:
            parsed = date.fromisoformat(appointment_date)
        except ValueError:
            return None
        if parsed.isoformat() != appointment_date or parsed < date.today():
            return None
        return parsed

    @staticmethod
    def _doctor_named(doctor_name: str) -> dict[str, str] | None:
        normalized = doctor_name.strip().casefold()
        return next(
            (doctor for doctor in DOCTORS if doctor["name"].casefold() == normalized),
            None,
        )

    @staticmethod
    def _valid_phone(phone_number: str) -> str | None:
        digits = _phone_digits(phone_number)
        return digits if 7 <= len(digits) <= 15 else None

    def _slot_is_available(self, doctor_name: str, appointment_date: str, time_slot: str) -> bool:
        return (
            time_slot in MOCK_TIME_SLOTS
            and not any(
                appointment["doctor"] == doctor_name
                and appointment["date"] == appointment_date
                and appointment["time_slot"] == time_slot
                and appointment["status"] == "active"
                for appointment in self._appointments
            )
        )

    async def check_doctor_availability(
        self, doctor_name_or_specialty: str, appointment_date: str
    ) -> dict[str, Any]:
        if self._validated_date(appointment_date) is None:
            return {
                "status": "invalid_date",
                "message": "Please provide a valid date in YYYY-MM-DD format that is today or later.",
            }

        query = doctor_name_or_specialty.strip().casefold()
        if not query:
            return {
                "status": "missing_details",
                "message": "Please provide a doctor's name or medical specialty.",
            }

        doctors = [
            doctor
            for doctor in DOCTORS
            if query in doctor["name"].casefold() or query in doctor["specialty"].casefold()
        ]
        if not doctors:
            return {
                "status": "not_found",
                "message": "I couldn't find a matching doctor or specialty in the mock directory.",
            }

        available = []
        for doctor in doctors:
            slots = [
                slot
                for slot in MOCK_TIME_SLOTS
                if self._slot_is_available(doctor["name"], appointment_date, slot)
            ]
            if slots:
                available.append(
                    {
                        "doctor": doctor["name"],
                        "specialty": doctor["specialty"],
                        "date": appointment_date,
                        "available_time_slots": slots,
                    }
                )
        return {
            "status": "available" if available else "unavailable",
            "doctors": available,
            "message": (
                "Here are the matching doctors and open mock slots."
                if available
                else "There are no open slots for that doctor or specialty on that date."
            ),
        }

    def doctors_for_date(self, appointment_date: str) -> dict[str, Any]:
        if self._validated_date(appointment_date) is None:
            return {
                "status": "invalid_date",
                "message": "Please provide a valid date in YYYY-MM-DD format that is today or later.",
                "doctors": [],
            }
        doctors = [
            {
                **doctor,
                "date": appointment_date,
                "available_time_slots": [
                    slot
                    for slot in MOCK_TIME_SLOTS
                    if self._slot_is_available(doctor["name"], appointment_date, slot)
                ],
            }
            for doctor in DOCTORS
        ]
        return {"status": "ok", "doctors": doctors}

    async def book_appointment(
        self,
        doctor_name: str,
        appointment_date: str,
        time_slot: str,
        phone_number: str,
        confirmed: bool,
    ) -> dict[str, Any]:
        doctor = self._doctor_named(doctor_name)
        if doctor is None:
            return {
                "status": "not_found",
                "message": "I couldn't find that doctor in the mock directory. Please check the doctor's name.",
            }
        if self._validated_date(appointment_date) is None:
            return {
                "status": "invalid_date",
                "message": "Please provide a valid date in YYYY-MM-DD format that is today or later.",
            }
        phone_digits = self._valid_phone(phone_number)
        if phone_digits is None:
            return {
                "status": "invalid_phone",
                "message": "Please repeat a phone number containing 7 to 15 digits.",
            }

        request = (doctor["name"], appointment_date, time_slot)
        if not self._slot_is_available(*request):
            return {
                "status": "unavailable",
                "message": "That exact slot is not available. Please check availability and choose an open slot.",
            }

        if not confirmed:
            self._pending_bookings[phone_digits] = request
            return {
                "status": "confirmation_required",
                "message": (
                    f"I heard your phone number as {phone_number.strip()}. "
                    f"Please confirm: book {doctor['name']} on {appointment_date} "
                    f"at {time_slot}? Say yes to book or no to stop."
                ),
            }

        if self._pending_bookings.get(phone_digits) != request:
            return {
                "status": "confirmation_required",
                "message": "I don't have an unexpired matching booking confirmation. Please review the details and confirm them first.",
            }

        if not self._slot_is_available(*request):
            self._pending_bookings.pop(phone_digits, None)
            return {
                "status": "unavailable",
                "message": "That slot was just taken, so I did not book it. Please check availability again.",
            }

        appointment = {
            "id": uuid.uuid4().hex,
            "doctor": doctor["name"],
            "specialty": doctor["specialty"],
            "date": appointment_date,
            "time_slot": time_slot,
            "phone_number": phone_digits,
            "status": "active",
        }
        self._appointments.append(appointment)
        self._pending_bookings.pop(phone_digits, None)
        return {
            "status": "booked",
            "appointment": {key: value for key, value in appointment.items() if key != "phone_number"},
            "message": "The appointment is booked.",
        }

    async def cancel_appointment(
        self,
        phone_number: str,
        confirmed: bool,
        appointment_id: str | None = None,
    ) -> dict[str, Any]:
        phone_digits = self._valid_phone(phone_number)
        if phone_digits is None:
            return {
                "status": "invalid_phone",
                "message": "Please repeat a phone number containing 7 to 15 digits.",
            }

        matches = [
            appointment
            for appointment in self._appointments
            if appointment["phone_number"] == phone_digits
            and appointment["status"] == "active"
        ]
        if appointment_id:
            matches = [appointment for appointment in matches if appointment["id"] == appointment_id]
        if not matches:
            return {
                "status": "not_found",
                "message": "I couldn't find an active appointment for that phone number and selection.",
            }
        if len(matches) > 1:
            return {
                "status": "multiple_matches",
                "appointments": [
                    {
                        "appointment_id": appointment["id"],
                        "doctor": appointment["doctor"],
                        "date": appointment["date"],
                        "time_slot": appointment["time_slot"],
                    }
                    for appointment in matches
                ],
                "message": "There is more than one active appointment for that number. Ask which listed appointment they mean, then call again with its appointment_id.",
            }

        appointment = matches[0]
        if not confirmed:
            self._pending_cancellations[phone_digits] = appointment["id"]
            return {
                "status": "confirmation_required",
                "message": (
                    f"I heard your phone number as {phone_number.strip()}. "
                    f"I found {appointment['doctor']} on {appointment['date']} "
                    f"at {appointment['time_slot']}. Should I cancel this appointment? "
                    "Say yes to cancel or no to keep it."
                ),
                "appointment": {
                    "appointment_id": appointment["id"],
                    "doctor": appointment["doctor"],
                    "date": appointment["date"],
                    "time_slot": appointment["time_slot"],
                },
            }

        if self._pending_cancellations.get(phone_digits) != appointment["id"]:
            return {
                "status": "confirmation_required",
                "message": "I don't have a matching pending cancellation confirmation. Please review the appointment details and confirm them first.",
            }

        appointment["status"] = "cancelled"
        self._pending_cancellations.pop(phone_digits, None)
        return {
            "status": "cancelled",
            "appointment": {
                "appointment_id": appointment["id"],
                "doctor": appointment["doctor"],
                "date": appointment["date"],
                "time_slot": appointment["time_slot"],
            },
            "message": "The appointment has been cancelled.",
        }

    def active_appointments(self) -> list[dict[str, str]]:
        return [appointment.copy() for appointment in self._appointments if appointment["status"] == "active"]

    def all_appointments(self) -> list[dict[str, str]]:
        return [appointment.copy() for appointment in self._appointments]


appointment_service = AppointmentService()


def create_appointment_tools() -> list[FunctionSchema]:
    async def check_availability_handler(params: FunctionCallParams) -> None:
        arguments = params.arguments
        result = await appointment_service.check_doctor_availability(
            str(arguments.get("doctor_name_or_specialty", "")),
            str(arguments.get("appointment_date", "")),
        )
        await params.result_callback(result)

    async def book_handler(params: FunctionCallParams) -> None:
        arguments = params.arguments
        result = await appointment_service.book_appointment(
            doctor_name=str(arguments.get("doctor_name", "")),
            appointment_date=str(arguments.get("appointment_date", "")),
            time_slot=str(arguments.get("time_slot", "")),
            phone_number=str(arguments.get("phone_number", "")),
            confirmed=arguments.get("confirmed") is True,
        )
        await params.result_callback(result)

    async def cancel_handler(params: FunctionCallParams) -> None:
        arguments = params.arguments
        result = await appointment_service.cancel_appointment(
            phone_number=str(arguments.get("phone_number", "")),
            confirmed=arguments.get("confirmed") is True,
            appointment_id=(
                str(arguments["appointment_id"])
                if arguments.get("appointment_id")
                else None
            ),
        )
        await params.result_callback(result)

    return [
        FunctionSchema(
            name="check_doctor_availability",
            description="Check mock doctor availability for a doctor name or specialty and date. Always call this before offering or booking a slot.",
            properties={
                "doctor_name_or_specialty": {
                    "type": "string",
                    "description": "Doctor's name or medical specialty.",
                },
                "appointment_date": {
                    "type": "string",
                    "description": "Appointment date in YYYY-MM-DD format.",
                },
            },
            required=["doctor_name_or_specialty", "appointment_date"],
            handler=check_availability_handler,
        ),
        FunctionSchema(
            name="book_appointment",
            description="Book one genuinely available mock slot. First call with confirmed=false to read the full phone number and appointment details back and request an explicit yes. Only call again with confirmed=true after the caller clearly says yes to that exact proposal. Never infer consent. A no means do not book.",
            properties={
                "doctor_name": {"type": "string", "description": "Exact doctor name returned by availability lookup."},
                "appointment_date": {"type": "string", "description": "Appointment date in YYYY-MM-DD format."},
                "time_slot": {"type": "string", "description": "Exact 24-hour time slot returned by availability lookup."},
                "phone_number": {"type": "string", "description": "Caller-provided spoken phone number."},
                "confirmed": {"type": "boolean", "description": "False for the confirmation request; true only after explicit caller approval."},
            },
            required=["doctor_name", "appointment_date", "time_slot", "phone_number", "confirmed"],
            handler=book_handler,
        ),
        FunctionSchema(
            name="cancel_appointment",
            description="Find an active appointment by the caller's phone number. First call with confirmed=false to read back the phone number and appointment details, then ask for explicit yes. Only call again with confirmed=true after the caller clearly says yes to that exact cancellation. A no means keep the appointment.",
            properties={
                "phone_number": {"type": "string", "description": "Caller-provided spoken phone number."},
                "confirmed": {"type": "boolean", "description": "False to request explicit cancellation confirmation; true only after explicit caller approval."},
                "appointment_id": {"type": "string", "description": "Optional appointment id to identify one appointment if this phone number has multiple active appointments."},
            },
            required=["phone_number", "confirmed"],
            handler=cancel_handler,
        ),
    ]
