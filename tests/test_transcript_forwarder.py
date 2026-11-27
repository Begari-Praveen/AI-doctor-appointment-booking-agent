import asyncio
import unittest

from pipecat.frames.frames import (
    LLMFullResponseEndFrame,
    LLMFullResponseStartFrame,
    LLMTextFrame,
    TranscriptionFrame,
)
from pipecat.processors.frame_processor import FrameDirection

from pipeline import TranscriptForwarder


class FakeConnection:
    def __init__(self) -> None:
        self.messages: list[dict[str, str]] = []

    def send_app_message(self, message: dict[str, str]) -> None:
        self.messages.append(message)


class TranscriptForwarderTests(unittest.TestCase):
    def test_forwards_user_and_assistant_transcript_events(self) -> None:
        async def run_test() -> None:
            connection = FakeConnection()
            processor = TranscriptForwarder(connection)
            await processor.process_frame(
                TranscriptionFrame(
                    text="I need an appointment",
                    user_id="browser",
                    timestamp="test",
                ),
                FrameDirection.DOWNSTREAM,
            )
            await processor.process_frame(
                LLMFullResponseStartFrame(),
                FrameDirection.DOWNSTREAM,
            )
            await processor.process_frame(
                LLMTextFrame(text="I can help."),
                FrameDirection.DOWNSTREAM,
            )
            await processor.process_frame(
                LLMFullResponseEndFrame(),
                FrameDirection.DOWNSTREAM,
            )

            self.assertEqual(
                connection.messages,
                [
                    {
                        "type": "transcript",
                        "role": "user",
                        "text": "I need an appointment",
                    },
                    {"type": "transcript", "role": "assistant_start"},
                    {
                        "type": "transcript",
                        "role": "assistant",
                        "text": "I can help.",
                    },
                    {"type": "transcript", "role": "assistant_end"},
                ],
            )

        asyncio.run(run_test())


if __name__ == "__main__":
    unittest.main()
