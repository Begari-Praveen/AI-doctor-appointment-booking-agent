import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  AudioLines,
  CalendarDays,
  ChevronDown,
  CircleHelp,
  Clock3,
  HeartPulse,
  LayoutDashboard,
  LoaderCircle,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Stethoscope,
  UsersRound,
  Wifi,
  WifiOff,
} from "lucide-react";

const navigation = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "doctors", label: "Doctors", icon: Stethoscope },
  { id: "voice", label: "Voice assistant", icon: AudioLines },
  { id: "appointments", label: "Appointments", icon: CalendarDays },
];

const pageTitles = {
  overview: "Overview",
  doctors: "Doctors & availability",
  voice: "Voice assistant",
  appointments: "Appointments",
};

function localDateString(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDate(value, options = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "—";
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isNaN(parsed.getTime())
    ? value
    : new Intl.DateTimeFormat("en-US", options).format(parsed);
}

function statusClasses(status) {
  return status === "cancelled"
    ? "bg-slate-100 text-slate-500"
    : "bg-teal-50 text-teal-800";
}

async function getJson(url) {
  const response = await fetch(url);
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.detail || `Request failed (${response.status}).`);
  }
  return payload;
}

function App() {
  const [activePage, setActivePage] = useState("overview");
  const [appointmentDate, setAppointmentDate] = useState(() => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return localDateString(tomorrow);
  });
  const [doctors, setDoctors] = useState([]);
  const [appointments, setAppointments] = useState([]);
  const [backendOnline, setBackendOnline] = useState(false);
  const [backendError, setBackendError] = useState("");
  const [loadingData, setLoadingData] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [voiceState, setVoiceState] = useState("disconnected");
  const [voiceError, setVoiceError] = useState("");
  const [transcript, setTranscript] = useState([]);
  const peerRef = useRef(null);
  const microphoneRef = useRef(null);
  const audioRef = useRef(null);
  const pcIdRef = useRef(null);

  const loadData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const [health, schedule, appointmentResult] = await Promise.all([
        getJson("/health"),
        getJson(`/api/doctors?appointment_date=${encodeURIComponent(appointmentDate)}`),
        getJson("/api/appointments"),
      ]);
      setBackendOnline(health.status === "ok");
      setDoctors(schedule.doctors);
      setAppointments(appointmentResult.appointments);
      setBackendError("");
    } catch (error) {
      setBackendOnline(false);
      setBackendError(error.message || "Could not connect to the backend.");
    } finally {
      setLoadingData(false);
      setRefreshing(false);
    }
  }, [appointmentDate]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const timer = window.setInterval(() => loadData(), 10000);
    return () => window.clearInterval(timer);
  }, [loadData]);

  const activeAppointments = useMemo(
    () => appointments.filter((item) => item.status === "active"),
    [appointments],
  );
  const upcomingAppointments = useMemo(
    () =>
      activeAppointments.filter(
        (item) => item.date && item.date >= localDateString(new Date()),
      ),
    [activeAppointments],
  );
  const availableDoctorCount = doctors.filter(
    (doctor) => doctor.available_time_slots.length > 0,
  ).length;
  const recentAppointments = [...appointments].reverse().slice(0, 4);

  const endCall = useCallback(async () => {
    const activePcId = pcIdRef.current;
    pcIdRef.current = null;
    if (peerRef.current) {
      peerRef.current.ontrack = null;
      peerRef.current.onconnectionstatechange = null;
      peerRef.current.close();
      peerRef.current = null;
    }
    if (microphoneRef.current) {
      microphoneRef.current.getTracks().forEach((track) => track.stop());
      microphoneRef.current = null;
    }
    if (audioRef.current) audioRef.current.srcObject = null;
    setVoiceState("disconnected");
    if (activePcId) {
      try {
        await fetch("/api/close", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pc_id: activePcId }),
        });
      } catch {
        setVoiceError("Call ended, but the backend session could not be notified.");
      }
    }
  }, []);

  useEffect(() => () => {
    const pcId = pcIdRef.current;
    if (peerRef.current) peerRef.current.close();
    if (microphoneRef.current) {
      microphoneRef.current.getTracks().forEach((track) => track.stop());
    }
    if (pcId) {
      fetch("/api/close", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pc_id: pcId }),
        keepalive: true,
      }).catch(() => {});
    }
  }, []);

  const startCall = async () => {
    setVoiceError("");
    setTranscript([]);
    setVoiceState("connecting");
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error("Microphone access is unavailable in this browser or page context.");
      }
      const microphone = await navigator.mediaDevices.getUserMedia({ audio: true });
      microphoneRef.current = microphone;
      const peer = new RTCPeerConnection();
      peerRef.current = peer;
      const pendingIceCandidates = [];
      let initialSdpCandidates = new Set();
      let initialSdpHasEndOfCandidates = false;
      let signalingReady = false;
      let signalingFailed = false;
      let iceCandidateQueue = Promise.resolve();

      const sendIceCandidate = (candidate) => {
        const patch = candidate
          ? {
              candidate: candidate.candidate,
              sdp_mid: candidate.sdpMid || "",
              sdp_mline_index: candidate.sdpMLineIndex ?? 0,
            }
          : { candidate: "", sdp_mid: "", sdp_mline_index: 0 };

        if (!signalingReady) {
          pendingIceCandidates.push(patch);
          return;
        }
        queueIceCandidatePatch(patch);
      };

      const queueIceCandidatePatch = (patch) => {
        if (signalingFailed) return;

        iceCandidateQueue = iceCandidateQueue.then(async () => {
          const response = await fetch("/api/offer", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              pc_id: pcIdRef.current,
              candidates: [patch],
            }),
          });
          const result = await response.json();
          if (!response.ok) {
            throw new Error(result.detail || "The backend rejected an ICE candidate.");
          }
        }).catch((error) => {
          signalingFailed = true;
          setVoiceError(`Could not complete WebRTC signaling: ${error.message}`);
          setVoiceState("disconnected");
          void endCall();
        });
      };

      peer.addEventListener("icecandidate", (event) => {
        if (!signalingReady) {
          pendingIceCandidates.push(event.candidate);
          return;
        }
        if (event.candidate) {
          if (initialSdpCandidates.has(event.candidate.candidate)) return;
        } else if (initialSdpHasEndOfCandidates) {
          return;
        }
        sendIceCandidate(event.candidate);
      });

      const transcriptChannel = peer.createDataChannel("transcript");
      transcriptChannel.addEventListener("message", (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type !== "transcript") return;
          if (message.role === "assistant_start") {
            setTranscript((items) => [...items, { role: "assistant", text: "" }]);
          } else if (message.role === "assistant_end") {
            loadData();
            return;
          } else if (message.role === "assistant") {
            setTranscript((items) => {
              const last = items[items.length - 1];
              if (last?.role === "assistant") {
                return [...items.slice(0, -1), { ...last, text: last.text + message.text }];
              }
              return [...items, { role: "assistant", text: message.text }];
            });
          } else if (message.role === "user") {
            setTranscript((items) => [...items, { role: "user", text: message.text }]);
          }
        } catch {
          setVoiceError("Received an unreadable transcript message from the voice service.");
        }
      });

      peer.addEventListener("track", (event) => {
        if (!audioRef.current) return;
        audioRef.current.srcObject = event.streams[0];
        audioRef.current.play().catch(() => {
          setVoiceError("Audio is connected, but playback was blocked by the browser.");
        });
      });
      peer.addEventListener("connectionstatechange", () => {
        if (peer.connectionState === "connected") {
          setVoiceState("connected");
        } else if (peer.connectionState === "failed") {
          setVoiceError("The WebRTC connection failed. Check the backend and try again.");
          setVoiceState("disconnected");
        } else if (peer.connectionState === "disconnected" || peer.connectionState === "closed") {
          setVoiceState("disconnected");
        }
      });
      microphone.getTracks().forEach((track) => peer.addTrack(track, microphone));

      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      const localSdp = peer.localDescription.sdp;
      initialSdpCandidates = new Set(
        (localSdp.match(/^a=candidate:.*$/gm) || []).map((line) => line.slice(2)),
      );
      initialSdpHasEndOfCandidates = /^a=end-of-candidates$/m.test(localSdp);

      const response = await fetch("/api/offer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sdp: localSdp,
          type: peer.localDescription.type,
        }),
      });
      const answer = await response.json();
      if (!response.ok) {
        throw new Error(answer.detail || "The backend rejected the voice session.");
      }
      pcIdRef.current = answer.pc_id;
      signalingReady = true;
      pendingIceCandidates.forEach((candidate) => {
        if (candidate && initialSdpCandidates.has(candidate.candidate)) return;
        if (!candidate && initialSdpHasEndOfCandidates) return;
        sendIceCandidate(candidate);
      });
      pendingIceCandidates.length = 0;
      await peer.setRemoteDescription(answer);
    } catch (error) {
      const permissionError = ["NotAllowedError", "NotFoundError", "NotReadableError"].includes(error.name);
      setVoiceError(
        permissionError
          ? "Microphone permission was denied or no usable microphone was found."
          : error.message || "Could not start the voice session.",
      );
      await endCall();
    }
  };

  const handleDateChange = (value) => {
    setAppointmentDate(value);
  };

  return (
    <div className="min-h-screen bg-[#f5f8fa] text-[#172a3a]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[258px] flex-col border-r border-[#e7edf0] bg-white lg:flex">
        <div className="flex h-[84px] items-center gap-3 border-b border-[#edf1f3] px-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0e5558] text-white shadow-sm">
            <HeartPulse size={21} strokeWidth={2.2} />
          </div>
          <div>
            <div className="text-[15px] font-bold tracking-[-0.03em] text-[#173542]">NovaxAI</div>
            <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Care workspace</div>
          </div>
        </div>

        <div className="px-4 pt-7">
          <div className="px-3 pb-3 text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">Workspace</div>
          <nav className="space-y-1">
            {navigation.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActivePage(id)}
                className={`group flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] font-semibold transition-colors ${
                  activePage === id
                    ? "bg-[#eaf5f3] text-[#0c5b5b]"
                    : "text-slate-500 hover:bg-slate-50 hover:text-[#173542]"
                }`}
              >
                <Icon size={17} strokeWidth={activePage === id ? 2.2 : 1.8} />
                <span>{label}</span>
                {id === "appointments" && activeAppointments.length > 0 && (
                  <span className="ml-auto rounded-full bg-white px-2 py-0.5 text-[10px] text-slate-500 ring-1 ring-slate-200">
                    {activeAppointments.length}
                  </span>
                )}
              </button>
            ))}
          </nav>
        </div>

        <div className="mt-auto p-4">
          <div className="rounded-2xl border border-[#e6efee] bg-[#f6faf9] p-4">
            <div className="flex items-center gap-2 text-xs font-bold text-[#17484a]">
              <Activity size={16} className="text-[#208b7d]" />
              In-memory demo
            </div>
            <p className="mb-0 mt-2 text-[11px] leading-5 text-slate-500">
              Records reset on restart. Do not expose this unauthenticated demo publicly.
            </p>
          </div>
          <div className="mt-4 flex items-center gap-2 px-2 text-[11px] text-slate-400">
            <span className={`h-2 w-2 rounded-full ${backendOnline ? "bg-emerald-500" : "bg-slate-300"}`} />
            {backendOnline ? "Backend operational" : "Backend unavailable"}
          </div>
        </div>
      </aside>

      <div className="lg:pl-[258px]">
        <header className="sticky top-0 z-20 border-b border-[#e7edf0] bg-white/95 backdrop-blur">
          <div className="flex min-h-[76px] items-center justify-between gap-4 px-5 sm:px-8">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0e5558] text-white lg:hidden">
                <HeartPulse size={19} />
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400">Doctor appointment assistant</div>
                <h1 className="mt-0.5 text-[18px] font-bold tracking-[-0.035em] text-[#183543] sm:text-[20px]">
                  {pageTitles[activePage]}
                </h1>
              </div>
            </div>
            <div className="flex items-center gap-2 sm:gap-3">
              <div className={`hidden items-center gap-2 rounded-full px-3 py-1.5 text-[11px] font-semibold sm:flex ${
                backendOnline ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"
              }`}>
                {backendOnline ? <Wifi size={14} /> : <WifiOff size={14} />}
                {backendOnline ? "Backend connected" : "Backend offline"}
              </div>
              <div className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11px] font-semibold ${
                voiceState === "connected"
                  ? "border-teal-100 bg-teal-50 text-teal-800"
                  : "border-slate-200 bg-white text-slate-500"
              }`}>
                <span className={`h-1.5 w-1.5 rounded-full ${
                  voiceState === "connected" ? "bg-teal-500" : voiceState === "connecting" ? "animate-pulse bg-amber-500" : "bg-slate-300"
                }`} />
                {voiceState === "connected" ? "Voice connected" : voiceState === "connecting" ? "Connecting" : "Voice offline"}
              </div>
            </div>
          </div>
          <nav className="soft-scrollbar flex gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 lg:hidden">
            {navigation.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActivePage(id)}
                className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold ${
                  activePage === id ? "bg-[#eaf5f3] text-[#0c5b5b]" : "text-slate-500"
                }`}
              >
                <Icon size={15} /> {label}
              </button>
            ))}
          </nav>
        </header>

        <main className="mx-auto max-w-[1440px] px-5 py-7 sm:px-8 sm:py-9">
          {backendError && (
            <div role="alert" className="mb-6 flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <CircleHelp size={18} className="mt-0.5 shrink-0" />
              <div>
                <div className="font-semibold">Backend connection issue</div>
                <p className="mb-0 mt-1 text-xs">{backendError}</p>
              </div>
              <button className="ml-auto text-xs font-bold underline" onClick={() => loadData(true)}>Retry</button>
            </div>
          )}

          {activePage === "overview" && (
            <OverviewPage
              appointments={appointments}
              activeAppointments={activeAppointments}
              upcomingAppointments={upcomingAppointments}
              doctors={doctors}
              availableDoctorCount={availableDoctorCount}
              recentAppointments={recentAppointments}
              loading={loadingData}
              appointmentDate={appointmentDate}
              onOpen={setActivePage}
              onDateChange={handleDateChange}
              onRefresh={() => loadData(true)}
              refreshing={refreshing}
            />
          )}
          {activePage === "doctors" && (
            <DoctorsPage
              doctors={doctors}
              appointmentDate={appointmentDate}
              onDateChange={handleDateChange}
              loading={loadingData}
            />
          )}
          {activePage === "voice" && (
            <VoicePage
              voiceState={voiceState}
              voiceError={voiceError}
              transcript={transcript}
              audioRef={audioRef}
              onStart={startCall}
              onEnd={endCall}
            />
          )}
          {activePage === "appointments" && (
            <AppointmentsPage
              appointments={appointments}
              loading={loadingData}
              onRefresh={() => loadData(true)}
              refreshing={refreshing}
            />
          )}
        </main>
      </div>
    </div>
  );
}

function SectionHeading({ eyebrow, title, description, action }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <div className="mb-2 text-[10px] font-bold uppercase tracking-[0.17em] text-[#26877b]">{eyebrow}</div>}
        <h2 className="m-0 text-[23px] font-bold tracking-[-0.04em] text-[#183543] sm:text-[26px]">{title}</h2>
        {description && <p className="mb-0 mt-2 text-[13px] leading-6 text-slate-500">{description}</p>}
      </div>
      {action}
    </div>
  );
}

function MetricCard({ label, value, note, icon: Icon, tone = "teal" }) {
  const palette = tone === "blue"
    ? "bg-blue-50 text-blue-700"
    : tone === "amber"
      ? "bg-amber-50 text-amber-700"
      : tone === "navy"
        ? "bg-slate-100 text-slate-700"
        : "bg-teal-50 text-teal-700";
  return (
    <article className="rounded-2xl border border-[#e8eef0] bg-white p-5 shadow-[0_3px_14px_rgba(27,57,73,0.035)]">
      <div className="flex items-start justify-between">
        <div className="text-[12px] font-semibold text-slate-500">{label}</div>
        <span className={`flex h-9 w-9 items-center justify-center rounded-xl ${palette}`}><Icon size={17} /></span>
      </div>
      <div className="mt-5 text-[29px] font-bold tracking-[-0.05em] text-[#183543]">{value}</div>
      <div className="mt-1 text-[11px] text-slate-400">{note}</div>
    </article>
  );
}

function OverviewPage({
  appointments,
  activeAppointments,
  upcomingAppointments,
  doctors,
  availableDoctorCount,
  recentAppointments,
  loading,
  appointmentDate,
  onOpen,
  onDateChange,
  onRefresh,
  refreshing,
}) {
  return (
    <>
      <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-[12px] font-medium text-slate-400">Your clinic workspace</div>
          <h2 className="mb-0 mt-1 text-[24px] font-bold tracking-[-0.045em] text-[#173542] sm:text-[29px]">
            Good care starts here.
          </h2>
        </div>
        <button onClick={onRefresh} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:border-slate-300 hover:bg-slate-50">
          <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh data
        </button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Total appointments" value={loading ? "—" : appointments.length} note="All recorded appointment statuses" icon={CalendarDays} />
        <MetricCard label="Upcoming appointments" value={loading ? "—" : upcomingAppointments.length} note="Active appointments from today onward" icon={Clock3} tone="blue" />
        <MetricCard label="Available doctors" value={loading ? "—" : availableDoctorCount} note={`With openings on ${formatDate(appointmentDate, { month: "short", day: "numeric" })}`} icon={UsersRound} tone="navy" />
        <MetricCard label="Active appointments" value={loading ? "—" : activeAppointments.length} note="Currently booked in this workspace" icon={Activity} tone="amber" />
      </div>

      <div className="mt-7 grid gap-5 xl:grid-cols-[1.42fr_0.88fr]">
        <section className="rounded-2xl border border-[#e8eef0] bg-white p-5 shadow-[0_3px_14px_rgba(27,57,73,0.035)] sm:p-6">
          <SectionHeading
            eyebrow="Schedule"
            title="Doctor availability"
            description="Live openings from the appointment service; request a time by voice."
            action={<button onClick={() => onOpen("doctors")} className="text-xs font-bold text-[#137b74] hover:text-[#0d5d59]">View all doctors <span aria-hidden>→</span></button>}
          />
          <div className="mb-4 flex items-center justify-between rounded-xl bg-[#f7fafb] px-3.5 py-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-600"><CalendarDays size={15} className="text-[#21877c]" /> Availability date</div>
            <input
              type="date"
              min={localDateString(new Date())}
              value={appointmentDate}
              onChange={(event) => onDateChange(event.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 outline-none focus:border-teal-500"
            />
          </div>
          <div className="divide-y divide-slate-100">
            {loading && <LoadingLine />}
            {!loading && doctors.map((doctor) => (
              <div key={doctor.name} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <DoctorAvatar name={doctor.name} />
                  <div>
                    <div className="text-[13px] font-bold text-[#1b3d4b]">{doctor.name}</div>
                    <div className="mt-1 text-[11px] capitalize text-slate-400">{doctor.specialty}</div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5 sm:justify-end">
                  {doctor.available_time_slots.length ? doctor.available_time_slots.slice(0, 3).map((slot) => (
                    <span key={slot} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10px] font-semibold text-slate-600">
                      {slot}
                    </span>
                  )) : <span className="rounded-lg bg-slate-100 px-2.5 py-1.5 text-[10px] font-semibold text-slate-400">No openings</span>}
                  {doctor.available_time_slots.length > 3 && (
                    <span className="px-1.5 py-1.5 text-[10px] text-slate-400">+{doctor.available_time_slots.length - 3}</span>
                  )}
                </div>
              </div>
            ))}
            {!loading && !doctors.length && <EmptyState title="No doctors found" message="Try another date or refresh the schedule." />}
          </div>
        </section>

        <section className="rounded-2xl border border-[#e8eef0] bg-white p-5 shadow-[0_3px_14px_rgba(27,57,73,0.035)] sm:p-6">
          <SectionHeading
            eyebrow="Activity"
            title="Recent appointments"
            description="Latest records returned by your backend."
            action={<button onClick={() => onOpen("appointments")} className="text-xs font-bold text-[#137b74] hover:text-[#0d5d59]">See all →</button>}
          />
          {loading ? <LoadingLine /> : recentAppointments.length ? (
            <div className="space-y-1">
              {recentAppointments.map((item) => (
                <div key={item.id} className="flex items-center gap-3 rounded-xl px-2 py-3 transition hover:bg-slate-50">
                  <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                    item.status === "cancelled" ? "bg-slate-100 text-slate-500" : "bg-[#eaf5f3] text-[#178174]"
                  }`}>
                    {item.status === "cancelled" ? <ArrowDownRight size={17} /> : <ArrowUpRight size={17} />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-bold text-[#264553]">{item.doctor}</div>
                    <div className="mt-1 truncate text-[10px] text-slate-400">{formatDate(item.date)} · {item.time_slot}</div>
                  </div>
                  <span className={`rounded-full px-2 py-1 text-[9px] font-bold capitalize ${statusClasses(item.status)}`}>{item.status}</span>
                </div>
              ))}
            </div>
          ) : <EmptyState title="No appointment activity yet" message="Booked appointments will appear here when the backend has records." />}
        </section>
      </div>

      <section className="mt-5 flex flex-col gap-4 rounded-2xl bg-[#143e4b] p-5 text-white sm:flex-row sm:items-center sm:justify-between sm:px-7 sm:py-6">
        <div className="flex items-center gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10"><AudioLines size={21} /></div>
          <div>
            <div className="text-[14px] font-bold">Talk to your appointment assistant</div>
            <div className="mt-1 text-[11px] text-white/65">Start a browser voice session with the existing Pipecat pipeline.</div>
          </div>
        </div>
        <button onClick={() => onOpen("voice")} className="shrink-0 rounded-xl bg-white px-4 py-2.5 text-xs font-bold text-[#164750] transition hover:bg-teal-50">Open voice assistant</button>
      </section>
    </>
  );
}

function DoctorsPage({ doctors, appointmentDate, onDateChange, loading }) {
  return (
    <>
      <SectionHeading
        eyebrow="Care team"
        title="Find an available doctor"
        description="Choose a date to view live openings. Request a time by voice; availability is checked again before booking."
        action={
          <label className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-semibold text-slate-500">
            <CalendarDays size={15} className="text-[#21877c]" />
            <input
              type="date"
              min={localDateString(new Date())}
              value={appointmentDate}
              onChange={(event) => onDateChange(event.target.value)}
              className="max-w-[138px] bg-transparent text-xs font-semibold text-slate-700 outline-none"
            />
          </label>
        }
      />
      {loading ? <LoadingLine /> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {doctors.map((doctor, index) => (
            <article key={doctor.name} className="rounded-2xl border border-[#e8eef0] bg-white p-5 shadow-[0_3px_14px_rgba(27,57,73,0.035)] transition hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(27,57,73,0.08)]">
              <div className="flex items-start justify-between">
                <DoctorAvatar name={doctor.name} large variant={index} />
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-bold ${
                  doctor.available_time_slots.length ? "bg-teal-50 text-teal-800" : "bg-slate-100 text-slate-500"
                }`}>
                  {doctor.available_time_slots.length ? `${doctor.available_time_slots.length} openings` : "Fully booked"}
                </span>
              </div>
              <h3 className="mb-0 mt-4 text-[16px] font-bold tracking-[-0.025em] text-[#1a3e4c]">{doctor.name}</h3>
              <div className="mt-1 text-[11px] capitalize text-slate-400">{doctor.specialty}</div>
              <div className="mt-5 border-t border-slate-100 pt-4">
                <div className="mb-3 flex items-center justify-between text-[10px] font-bold uppercase tracking-[0.12em] text-slate-400">
                  <span>Available times</span><span>{formatDate(appointmentDate, { month: "short", day: "numeric" })}</span>
                </div>
                {doctor.available_time_slots.length ? (
                  <div className="flex flex-wrap gap-2">
                    {doctor.available_time_slots.map((slot) => (
                      <span key={slot} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-600">
                        {slot}
                      </span>
                    ))}
                  </div>
                ) : <p className="mb-0 text-xs text-slate-400">No available times on this date.</p>}
              </div>
            </article>
          ))}
          {!doctors.length && <div className="col-span-full"><EmptyState title="No availability to show" message="Choose a valid date and try again." /></div>}
        </div>
      )}
    </>
  );
}

function VoicePage({ voiceState, voiceError, transcript, audioRef, onStart, onEnd }) {
  const transcriptEndRef = useRef(null);
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [transcript]);

  return (
    <>
      <SectionHeading
        eyebrow="Pipecat voice session"
        title="Your voice assistant"
        description="Speak naturally to check availability and manage appointment requests."
      />
      <div className="grid gap-5 xl:grid-cols-[0.88fr_1.12fr]">
        <section className="overflow-hidden rounded-2xl border border-[#e8eef0] bg-white shadow-[0_3px_14px_rgba(27,57,73,0.035)]">
          <div className="bg-[#143e4b] px-6 py-7 text-white sm:px-8 sm:py-9">
            <div className="flex items-center gap-3">
              <div className={`flex h-11 w-11 items-center justify-center rounded-2xl ${
                voiceState === "connected" ? "bg-teal-300/20 text-teal-100" : "bg-white/10 text-white"
              }`}>
                {voiceState === "connected" ? <AudioLines size={21} /> : <Mic size={21} />}
              </div>
              <div>
                <div className="text-[14px] font-bold">Appointment assistant</div>
                <div className="mt-1 flex items-center gap-1.5 text-[10px] text-white/65">
                  <span className={`h-1.5 w-1.5 rounded-full ${
                    voiceState === "connected" ? "bg-emerald-300" : voiceState === "connecting" ? "animate-pulse bg-amber-300" : "bg-slate-400"
                  }`} />
                  {voiceState === "connected" ? "Connected and listening" : voiceState === "connecting" ? "Setting up secure audio" : "Not connected"}
                </div>
              </div>
            </div>
            <div className="mx-auto my-9 flex h-40 w-40 items-center justify-center rounded-full border border-white/10 bg-white/[0.045]">
              <div className={`flex h-28 w-28 items-center justify-center rounded-full border border-white/10 bg-white/[0.08] ${
                voiceState === "connected" ? "text-teal-200" : "text-white/75"
              }`}>
                {voiceState === "connected" ? <AudioLines size={38} strokeWidth={1.5} /> : <Mic size={36} strokeWidth={1.5} />}
              </div>
            </div>
            <div className="text-center">
              <div className="text-[13px] font-bold">{voiceState === "connected" ? "You’re connected" : "Ready when you are"}</div>
              <div className="mt-1.5 text-[11px] text-white/60">
                {voiceState === "connected" ? "Your microphone is active for this session." : "Allow microphone access to begin a conversation."}
              </div>
            </div>
          </div>
          <div className="p-5 sm:p-6">
            <div className="flex gap-3">
              <button
                onClick={onStart}
                disabled={voiceState === "connecting" || voiceState === "connected"}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#0f6c68] px-4 py-3 text-xs font-bold text-white shadow-sm transition hover:bg-[#0b5956] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {voiceState === "connecting" ? <LoaderCircle size={16} className="animate-spin" /> : <Phone size={15} />}
                {voiceState === "connecting" ? "Connecting…" : "Start call"}
              </button>
              <button
                onClick={onEnd}
                disabled={voiceState === "disconnected"}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs font-bold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <PhoneOff size={15} /> End call
              </button>
            </div>
            <audio ref={audioRef} autoPlay playsInline className="hidden" />
            {voiceError && (
              <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-[11px] leading-5 text-rose-800">
                <MicOff size={15} className="mt-0.5 shrink-0" />{voiceError}
              </div>
            )}
            <div className="mt-5 flex items-start gap-2.5 rounded-xl bg-[#f7fafb] p-3.5 text-[10px] leading-5 text-slate-500">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[#238276]" />
              Your browser will request microphone permission. Voice processing uses the configured backend services.
            </div>
          </div>
        </section>

        <section className="flex min-h-[470px] flex-col rounded-2xl border border-[#e8eef0] bg-white shadow-[0_3px_14px_rgba(27,57,73,0.035)]">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 sm:px-6">
            <div>
              <div className="text-[13px] font-bold text-[#1b3e4b]">Live transcript</div>
              <div className="mt-1 text-[10px] text-slate-400">Messages appear as they are received from the voice pipeline.</div>
            </div>
            <span className={`rounded-full px-2.5 py-1 text-[9px] font-bold ${
              voiceState === "connected" ? "bg-teal-50 text-teal-800" : "bg-slate-100 text-slate-500"
            }`}>{voiceState === "connected" ? "LIVE" : "IDLE"}</span>
          </div>
          <div className="soft-scrollbar flex flex-1 flex-col gap-4 overflow-y-auto p-5 sm:p-6">
            {!transcript.length && (
              <div className="m-auto max-w-[260px] text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#f0f6f6] text-[#6a9c98]"><AudioLines size={20} /></div>
                <div className="mt-3 text-xs font-semibold text-slate-500">No conversation yet</div>
                <p className="mb-0 mt-1 text-[10px] leading-5 text-slate-400">Start a call and your conversation transcript will show here.</p>
              </div>
            )}
            {transcript.map((message, index) => (
              <div key={`${message.role}-${index}`} className={`flex ${message.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[86%] rounded-2xl px-4 py-3 ${
                  message.role === "user"
                    ? "rounded-br-md bg-[#eaf5f3] text-[#164c4b]"
                    : "rounded-bl-md bg-[#f4f7f9] text-[#344e5b]"
                }`}>
                  <div className="mb-1.5 text-[9px] font-bold uppercase tracking-[0.12em] opacity-60">{message.role === "user" ? "You" : "Assistant"}</div>
                  <div className="whitespace-pre-wrap text-[12px] leading-5">{message.text || <span className="text-slate-400">Listening…</span>}</div>
                </div>
              </div>
            ))}
            <div ref={transcriptEndRef} />
          </div>
          <div className="border-t border-slate-100 px-5 py-3 text-[10px] text-slate-400 sm:px-6">
            {voiceState === "connected" ? "Voice session is active. End the call to stop microphone capture." : "Transcript is empty until a real voice session sends messages."}
          </div>
        </section>
      </div>
    </>
  );
}

function AppointmentsPage({ appointments, loading, onRefresh, refreshing }) {
  return (
    <>
      <SectionHeading
        eyebrow="Appointment records"
        title="Appointments"
        description="Active and cancelled records returned by the existing appointment service."
        action={
          <button onClick={onRefresh} className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-600 shadow-sm transition hover:bg-slate-50">
            <RefreshCw size={14} className={refreshing ? "animate-spin" : ""} /> Refresh
          </button>
        }
      />
      <section className="overflow-hidden rounded-2xl border border-[#e8eef0] bg-white shadow-[0_3px_14px_rgba(27,57,73,0.035)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
          <div>
            <div className="text-[13px] font-bold text-[#1b3e4b]">Appointment list</div>
            <div className="mt-1 text-[10px] text-slate-400">{loading ? "Loading records…" : `${appointments.length} record${appointments.length === 1 ? "" : "s"}`}</div>
          </div>
          <div className="flex gap-2 text-[10px] font-semibold">
            <span className="rounded-full bg-teal-50 px-2.5 py-1 text-teal-800">{appointments.filter((item) => item.status === "active").length} active</span>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-slate-500">{appointments.filter((item) => item.status === "cancelled").length} cancelled</span>
          </div>
        </div>
        <div className="soft-scrollbar overflow-x-auto">
          <table className="w-full min-w-[790px] border-collapse text-left">
            <thead>
              <tr className="bg-[#f8fafb] text-[9px] font-bold uppercase tracking-[0.13em] text-slate-400">
                <th className="px-6 py-3.5">Patient phone</th>
                <th className="px-5 py-3.5">Doctor</th>
                <th className="px-5 py-3.5">Speciality</th>
                <th className="px-5 py-3.5">Appointment date</th>
                <th className="px-5 py-3.5">Time</th>
                <th className="px-5 py-3.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {appointments.map((item) => (
                <tr key={item.id} className="text-[11px] transition hover:bg-slate-50/70">
                  <td className="px-6 py-4 font-semibold text-[#294958]">{item.phone_number || "—"}</td>
                  <td className="px-5 py-4 font-semibold text-[#294958]">{item.doctor}</td>
                  <td className="px-5 py-4 capitalize text-slate-500">{item.specialty}</td>
                  <td className="px-5 py-4 text-slate-500">{formatDate(item.date)}</td>
                  <td className="px-5 py-4 font-semibold text-slate-600">{item.time_slot}</td>
                  <td className="px-5 py-4"><span className={`rounded-full px-2.5 py-1 text-[9px] font-bold capitalize ${statusClasses(item.status)}`}>{item.status}</span></td>
                </tr>
              ))}
              {!loading && appointments.length === 0 && (
                <tr><td colSpan="6"><EmptyState title="No appointments yet" message="Appointments will appear here when they are created through the voice assistant." /></td></tr>
              )}
              {loading && <tr><td colSpan="6" className="px-6 py-8"><LoadingLine /></td></tr>}
            </tbody>
          </table>
        </div>
        <div className="border-t border-slate-100 px-6 py-3 text-[10px] text-slate-400">Data is read from the FastAPI appointment endpoint; no sample records are displayed.</div>
      </section>
    </>
  );
}

function DoctorAvatar({ name, large = false, variant = 0 }) {
  const initials = name.split(" ").filter((part) => part !== "Dr.").map((part) => part[0]).slice(0, 2).join("");
  const colors = ["bg-[#e5f2f1] text-[#24766f]", "bg-[#edf1fa] text-[#536b9a]", "bg-[#f6eee7] text-[#a16a3b]"];
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-2xl font-bold ${colors[variant % colors.length]} ${
      large ? "h-12 w-12 text-[13px]" : "h-10 w-10 text-[11px]"
    }`}>
      {initials}
    </span>
  );
}

function LoadingLine() {
  return (
    <div className="flex items-center gap-2 py-5 text-xs text-slate-400">
      <LoaderCircle size={15} className="animate-spin" /> Loading backend data…
    </div>
  );
}

function EmptyState({ title, message }) {
  return (
    <div className="px-4 py-9 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-slate-100 text-slate-400"><ChevronDown size={17} /></div>
      <div className="mt-3 text-xs font-bold text-slate-600">{title}</div>
      <p className="mb-0 mt-1 text-[10px] leading-5 text-slate-400">{message}</p>
    </div>
  );
}

export default App;
