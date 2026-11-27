import os
from pathlib import Path

from dotenv import load_dotenv
from appointments import create_appointment_tools
from pipecat.frames.frames import (
    LLMFullResponseEndFrame,
    LLMFullResponseStartFrame,
    LLMTextFrame,
    TranscriptionFrame,
)
from pipecat.pipeline.pipeline import Pipeline
from pipecat.processors.aggregators.llm_context import LLMContext
from pipecat.processors.aggregators.llm_response_universal import LLMContextAggregatorPair
from pipecat.processors.frame_processor import FrameDirection, FrameProcessor
from pipecat.services.elevenlabs.stt import CommitStrategy, ElevenLabsRealtimeSTTService
from pipecat.services.elevenlabs.tts import ElevenLabsTTSService
from pipecat.services.google.llm import GoogleLLMService
from pipecat.transports.base_transport import TransportParams
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.transport import SmallWebRTCTransport


VOICE_ASSISTANT_SYSTEM_INSTRUCTION = (
    "You are a clear, conversational doctor appointment assistant. "
    "Always respond in English, regardless of the language the caller uses. "
    "Understand the caller in their language, but speak your answer in clear, natural English. "
    "Use the appointment tools for availability, booking, and cancellation; "
    "never claim an action succeeded unless its tool result says it did. "
    "Ask for missing details. For booking and cancellation, read the caller's "
    "phone number and exact appointment details back, ask for explicit yes/no, "
    "and do not submit confirmed=true unless the caller clearly says yes to that "
    "specific action. A no means do not perform it. Use only the mock availability "
    "returned by the tools."
)


class TranscriptForwarder(FrameProcessor):
    def __init__(self, connection: SmallWebRTCConnection) -> None:
        super().__init__()
        self._connection = connection

    async def process_frame(self, frame, direction: FrameDirection) -> None:
        await super().process_frame(frame, direction)
        if direction == FrameDirection.DOWNSTREAM:
            if isinstance(frame, TranscriptionFrame):
                self._connection.send_app_message(
                    {"type": "transcript", "role": "user", "text": frame.text}
                )
            elif isinstance(frame, LLMFullResponseStartFrame):
                self._connection.send_app_message(
                    {"type": "transcript", "role": "assistant_start"}
                )
            elif isinstance(frame, LLMTextFrame):
                self._connection.send_app_message(
                    {"type": "transcript", "role": "assistant", "text": frame.text}
                )
            elif isinstance(frame, LLMFullResponseEndFrame):
                self._connection.send_app_message(
                    {"type": "transcript", "role": "assistant_end"}
                )
        await self.push_frame(frame, direction)


def create_pipeline(connection: SmallWebRTCConnection) -> Pipeline:
    """Create a browser-audio pipeline that transcribes speech and responds with Gemini."""
    load_dotenv(dotenv_path=Path(__file__).with_name(".env"))

    elevenlabs_api_key = os.getenv("ELEVENLABS_API_KEY")
    if not elevenlabs_api_key:
        raise RuntimeError("ELEVENLABS_API_KEY must be set to create the voice pipeline")

    stt = ElevenLabsRealtimeSTTService(
        api_key=elevenlabs_api_key,
        commit_strategy=CommitStrategy.VAD,
    )
    elevenlabs_voice_id = os.getenv("ELEVENLABS_VOICE_ID")
    if not elevenlabs_voice_id:
        raise RuntimeError("ELEVENLABS_VOICE_ID must be set to create the voice pipeline")

    gemini_api_key = os.getenv("GEMINI_API_KEY")
    if not gemini_api_key:
        raise RuntimeError("GEMINI_API_KEY must be set to create the voice pipeline")

    llm = GoogleLLMService(
        api_key=gemini_api_key,
        settings=GoogleLLMService.Settings(
            model="gemini-3.5-flash-lite",
            system_instruction=VOICE_ASSISTANT_SYSTEM_INSTRUCTION,
        ),
    )
    tts = ElevenLabsTTSService(
        api_key=elevenlabs_api_key,
        settings=ElevenLabsTTSService.Settings(
            voice=elevenlabs_voice_id,
            model="eleven_flash_v2_5",
        ),
    )
    context = LLMContext(tools=create_appointment_tools())
    user_aggregator, assistant_aggregator = LLMContextAggregatorPair(context)
    transport = SmallWebRTCTransport(
        webrtc_connection=connection,
        params=TransportParams(audio_in_enabled=True, audio_out_enabled=True),
    )
    user_transcript = TranscriptForwarder(connection)
    assistant_transcript = TranscriptForwarder(connection)

    return Pipeline(
        [
            transport.input(),
            stt,
            user_transcript,
            user_aggregator,
            llm,
            assistant_transcript,
            tts,
            transport.output(),
            assistant_aggregator,
        ]
    )
