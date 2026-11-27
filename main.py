import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from appointments import appointment_service
from pipecat.pipeline.worker import PipelineParams, PipelineWorker
from pipecat.transports.smallwebrtc.connection import SmallWebRTCConnection
from pipecat.transports.smallwebrtc.request_handler import (
    IceCandidate,
    SmallWebRTCPatchRequest,
    SmallWebRTCRequest,
    SmallWebRTCRequestHandler,
)
from pipecat.utils.asyncio.task_manager import TaskManager
from pipecat.workers.runner import WorkerRunner

from pipeline import create_pipeline


@dataclass
class VoiceSession:
    connection: SmallWebRTCConnection
    runner: WorkerRunner
    runner_task: asyncio.Task[None]


class OfferRequest(BaseModel):
    sdp: str
    type: Literal["offer", "answer"]
    pc_id: str | None = None
    restart_pc: bool = False
    request_data: Any | None = None


class CloseRequest(BaseModel):
    pc_id: str


class IceCandidateRequest(BaseModel):
    candidate: str
    sdp_mid: str
    sdp_mline_index: int


class IceCandidatePatchRequest(BaseModel):
    pc_id: str
    candidates: list[IceCandidateRequest]


request_handler = SmallWebRTCRequestHandler()
sessions: dict[str, VoiceSession] = {}


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    active_sessions = list(sessions.values())
    for session in active_sessions:
        await session.runner.cancel("FastAPI application is shutting down")
        await session.connection.disconnect()
    if active_sessions:
        await asyncio.gather(
            *(session.runner_task for session in active_sessions),
            return_exceptions=True,
        )
    await request_handler.close()


app = FastAPI(
    title="NexovAI Voice AI Doctor Appointment Assistant",
    lifespan=lifespan,
)

frontend_dist = Path(__file__).with_name("frontend") / "dist"
frontend_assets = frontend_dist / "assets"
if frontend_assets.is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=frontend_assets),
        name="frontend-assets",
    )


@app.get("/")
def dashboard_page() -> FileResponse:
    react_dashboard = frontend_dist / "index.html"
    if not react_dashboard.is_file():
        raise HTTPException(
            status_code=503,
            detail="React frontend is not built. Run npm ci and npm run build in the frontend directory.",
        )
    return FileResponse(react_dashboard, media_type="text/html")


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/doctors")
def list_doctors(appointment_date: str) -> dict[str, Any]:
    result = appointment_service.doctors_for_date(appointment_date)
    if result["status"] == "invalid_date":
        raise HTTPException(status_code=422, detail=result["message"])
    return result


@app.get("/api/appointments")
def list_appointments() -> dict[str, list[dict[str, str]]]:
    return {"appointments": appointment_service.all_appointments()}


@app.post("/api/offer")
async def create_voice_session(request: OfferRequest) -> dict[str, str]:
    async def start_pipeline(connection: SmallWebRTCConnection) -> None:
        try:
            worker = PipelineWorker(
                create_pipeline(connection),
                params=PipelineParams(
                    audio_in_sample_rate=16000,
                    audio_out_sample_rate=24000,
                ),
                name=f"voice-session-{connection.pc_id}",
            )
            loop = asyncio.get_running_loop()
            task_manager = TaskManager(loop=loop)
            runner = WorkerRunner(
                handle_sigint=False,
                handle_sigterm=False,
                task_manager=task_manager,
            )
            await runner.add_workers(worker)
            runner_task = loop.create_task(
                runner.run(auto_end=False),
                name=f"voice-runner-{connection.pc_id}",
            )
            session = VoiceSession(connection, runner, runner_task)
            sessions[connection.pc_id] = session
            runner_task.add_done_callback(
                lambda _: sessions.pop(connection.pc_id, None)
            )
        except Exception:
            await connection.disconnect()
            raise

    try:
        answer = await request_handler.handle_web_request(
            SmallWebRTCRequest(**request.model_dump()),
            start_pipeline,
        )
    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Could not start the voice session: {error}",
        ) from error

    if answer is None:
        raise HTTPException(status_code=500, detail="No WebRTC answer was generated")
    return answer


@app.patch("/api/offer")
async def patch_voice_session(request: IceCandidatePatchRequest) -> dict[str, str]:
    patch_request = SmallWebRTCPatchRequest(
        pc_id=request.pc_id,
        candidates=[
            IceCandidate(
                candidate=candidate.candidate,
                sdp_mid=candidate.sdp_mid,
                sdp_mline_index=candidate.sdp_mline_index,
            )
            for candidate in request.candidates
        ],
    )
    try:
        await request_handler.handle_patch_request(patch_request)
    except HTTPException:
        raise
    except Exception as error:
        raise HTTPException(
            status_code=500,
            detail=f"Could not add WebRTC ICE candidates: {error}",
        ) from error
    return {"status": "success"}


@app.post("/api/close")
async def close_voice_session(request: CloseRequest) -> dict[str, str]:
    session = sessions.get(request.pc_id)
    if session is not None:
        await session.connection.disconnect()
        await session.runner.cancel("Browser voice session ended")
        await asyncio.gather(session.runner_task, return_exceptions=True)
    return {"status": "closed"}
