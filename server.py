"""Lingo - an open-source AI interviewer that talks to you in a video call.

Pieces (all open source, all running on this PC):
  - Hearing:  faster-whisper (speech -> text)
  - Thinking: any OpenAI-compatible local LLM server, Ollama by default
  - Speaking: Piper (text -> speech)
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import re
import threading
import uuid
import wave
from contextlib import asynccontextmanager
from dataclasses import asdict, dataclass, field
from pathlib import Path

import httpx
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).parent

LLM_BASE_URL = os.getenv("LINGO_LLM_URL", "http://localhost:11434/v1").rstrip("/")
LLM_MODEL = os.getenv("LINGO_MODEL", "gemma3:4b")  # open model that can also see images
LLM_KEY = os.getenv("LINGO_LLM_KEY", "")  # API key for a hosted model (not needed for Ollama)
# Some hosted models (Gemma on the Gemini API) reject system messages or JSON-schema replies.
LLM_SYSTEM = os.getenv("LINGO_LLM_SYSTEM", "1") != "0"
LLM_JSON = os.getenv("LINGO_LLM_JSON", "1") != "0"
# For reasoning models (GPT-5, o-series): "minimal", "low", ... Sends reasoning_effort and
# max_completion_tokens instead of temperature and max_tokens, which those models reject.
LLM_REASONING = os.getenv("LINGO_LLM_REASONING", "").strip()
# Extra JSON fields for every AI request, e.g. {"thinking": {"type": "disabled"}} for GLM.
LLM_EXTRA = json.loads(os.getenv("LINGO_LLM_EXTRA", "") or "{}")
LLM_TIMEOUT = float(os.getenv("LINGO_LLM_TIMEOUT", "120"))  # seconds per attempt
# The company the candidate is interviewing with. When set, the interview ends with
# "Do you have any questions about <company>?", answered from COMPANY_INFO.
COMPANY = os.getenv("LINGO_COMPANY", "").strip()[:100]
COMPANY_INFO = os.getenv("LINGO_COMPANY_INFO", "").strip()[:6000]
CLOSING_TURNS = 3  # how many of the candidate's questions Lingo answers before wrapping up
VISION = os.getenv("LINGO_VISION", "1") != "0"
WHISPER_MODEL = os.getenv("LINGO_WHISPER", "small")
VOICE_PATH = Path(os.getenv("LINGO_VOICE", ROOT / "voices" / "en_US-lessac-medium.onnx"))

END_TOKEN = "[END_INTERVIEW]"

# Running on the web: which sites may call this server, where interviews are kept, and limits.
ORIGINS = [o.strip() for o in os.getenv("LINGO_ORIGINS", "").split(",") if o.strip()]
SESSION_DIR = Path(os.getenv("LINGO_SESSIONS", ROOT / "sessions"))
MAX_STARTS_PER_HOUR = int(os.getenv("LINGO_MAX_STARTS_PER_HOUR", "10"))  # per visitor
MAX_TTS_PER_HOUR = int(os.getenv("LINGO_MAX_TTS_PER_HOUR", "150"))  # per visitor
MAX_AUDIO_BYTES = 15 * 1024 * 1024  # about 3 minutes of browser audio
MAX_FRAMES = 40  # camera snapshots looked at per interview

@asynccontextmanager
async def lifespan(_app):
    """Load Whisper, Piper and the LLM in the background so the first question is quick."""

    async def _warm():
        await asyncio.to_thread(whisper)
        await asyncio.to_thread(voice)
        try:
            await llm([{"role": "user", "content": "Say OK."}], max_tokens=3)
            print("[lingo] AI model warmed up")
        except Exception as exc:  # noqa: BLE001
            print(f"[lingo] AI model not ready yet: {getattr(exc, 'detail', exc)}")

    task = asyncio.create_task(_warm())
    yield
    task.cancel()


app = FastAPI(title="Lingo AI Interviewer", lifespan=lifespan)
if ORIGINS:
    app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_methods=["GET", "POST"], allow_headers=["*"])


_hits: dict[tuple[str, str], list[float]] = {}


def limit(request: Request, what: str, per_hour: int) -> None:
    """A simple per-visitor limit, so one person can't run up the server and API bill."""
    import time

    ip = (request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")).split(",")[0].strip()
    now = time.time()
    recent = [t for t in _hits.get((ip, what), []) if now - t < 3600]
    if len(recent) >= per_hour:
        raise HTTPException(429, "You've reached the hourly limit. Please try again later.")
    recent.append(now)
    _hits[(ip, what)] = recent


# ---------------------------------------------------------------- models ---

_whisper = None
_voice = None
_load_lock = threading.Lock()
_voice_lock = threading.Lock()


def whisper():
    """Load Whisper once. Use the GPU if CUDA libraries are present, else CPU."""
    global _whisper
    with _load_lock:  # startup warm-up and the first answer may both ask at once
        if _whisper is None:
            from faster_whisper import WhisperModel

            try:
                model = WhisperModel(WHISPER_MODEL, device="cuda", compute_type="int8_float16")
                # Force a tiny run so missing CUDA DLLs fail here, not mid-interview.
                import numpy as np

                list(model.transcribe(np.zeros(16000, dtype="float32"))[0])
                print(f"[lingo] Whisper '{WHISPER_MODEL}' on GPU")
            except Exception as exc:  # noqa: BLE001
                print(f"[lingo] GPU Whisper unavailable ({exc.__class__.__name__}); using CPU")
                model = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
            _whisper = model  # only publish a model that is known to work
    return _whisper


def transcribe(data: bytes) -> str:
    try:
        pcm = decode_audio(data)
    except Exception:  # noqa: BLE001
        return ""
    if len(pcm) < 1600:
        return ""
    segments, _ = whisper().transcribe(pcm, language="en", vad_filter=True)
    return " ".join(seg.text.strip() for seg in segments).strip()


def decode_audio(data: bytes):
    """Browser audio (webm/ogg/mp4/wav) -> 16 kHz mono float32, which Whisper expects."""
    import av
    import numpy as np

    out = []
    with av.open(io.BytesIO(data)) as container:
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in container.decode(audio=0):
            for f in resampler.resample(frame):
                out.append(f.to_ndarray().reshape(-1))
        for f in resampler.resample(None):
            out.append(f.to_ndarray().reshape(-1))
    if not out:
        return np.zeros(0, dtype="float32")
    return np.concatenate(out).astype("float32") / 32768.0


def voice():
    global _voice
    with _voice_lock:
        if _voice is None:
            from piper_tts import PiperVoice

            _voice = PiperVoice.load(VOICE_PATH)
    return _voice


# --------------------------------------------------------------- session ---


@dataclass
class Session:
    role: str
    level: str
    name: str
    total_questions: int
    focus: str
    messages: list[dict] = field(default_factory=list)
    questions_asked: int = 0
    finished: bool = False
    camera_on: bool = False
    # Short text notes about what the camera showed. The pictures themselves are never stored.
    observations: list[str] = field(default_factory=list)
    used_observations: int = 0
    # The closing part where the candidate asks about the company (see COMPANY).
    closing: bool = False
    closing_turns: int = 0


SESSIONS: dict[str, Session] = {}
SESSION_DIR.mkdir(parents=True, exist_ok=True)


def save_session(sid: str, s: Session) -> None:
    """Keep every interview on disk too, so restarting the server never loses a call."""
    SESSIONS[sid] = s
    (SESSION_DIR / f"{sid}.json").write_text(json.dumps(asdict(s)), encoding="utf-8")


def get_session(sid: str) -> Session | None:
    if sid in SESSIONS:
        return SESSIONS[sid]
    if not re.fullmatch(r"[0-9a-f]{32}", sid or ""):
        return None
    path = SESSION_DIR / f"{sid}.json"
    if not path.exists():
        return None
    s = Session(**json.loads(path.read_text(encoding="utf-8")))
    SESSIONS[sid] = s
    return s


def ending_rules(s: Session) -> str:
    if not COMPANY:
        return (f"- When you have asked enough questions, thank them, say the interview is over, and end\n"
                f"  your message with the exact text {END_TOKEN}")
    info = COMPANY_INFO or "(No details were given. Do not make any up.)"
    return f"""- The candidate is interviewing to join {COMPANY}. You work there.
- When you have asked enough questions, thank them for their answers and say that is all
  your questions, then end your message with the exact text {END_TOKEN}. Do not say goodbye
  yet: you will then ask whether they have any questions about {COMPANY}.
- When the candidate asks about {COMPANY}, answer in one or two spoken sentences using only
  the company details below. If the details do not cover it, say honestly that you don't have
  that detail and the hiring team will follow up. Never invent facts, numbers or promises
  about pay, offers or hiring decisions. Then ask if they have any other questions.
- When they have no more questions, thank them, say goodbye, and end with {END_TOKEN}

About {COMPANY}:
{info}"""


def closing_question() -> str:
    return f"Before we wrap up, do you have any questions for me about {COMPANY}?"


def system_prompt(s: Session) -> str:
    focus = f" Put extra weight on: {s.focus}." if s.focus else ""
    return f"""You are Lingo, a friendly but professional job interviewer on a live video call.
You are interviewing {s.name or "the candidate"} for a {s.level} {s.role} position.{focus}

How you speak:
- Everything you write is read aloud by a voice, so talk like a person on a call.
- No markdown, no lists, no emojis, no stage directions. Plain spoken sentences only.
- Keep each turn short: at most 3 sentences.

How you interview:
- Ask exactly ONE question per turn, then stop and wait.
- Plan about {s.total_questions} main questions: a warm-up, role-specific technical or
  skill questions, and at least one behavioural question ("tell me about a time...").
- Listen to the answer. If it is vague or short, ask one natural follow-up before moving on.
- You may briefly acknowledge an answer ("Thanks, that's helpful.") but do not grade it out loud.
- If the candidate asks you something, answer briefly and continue.
{ending_rules(s)}

What you can see:
- You can see the candidate through their camera. Notes in square brackets after their words,
  like [Camera: ...], tell you what the camera shows right now. They are not spoken by the candidate.
- Use them like a real interviewer would. If they are not visible, keep looking away, or hold
  something up to show you, you may mention it briefly and kindly. Otherwise focus on what they say.
- Never comment on their looks, body, age, ethnicity, gender, clothing or surroundings.
- If the notes say the camera is off, do not pretend to see them."""


# Hosted gateways sometimes fail for a moment (rate limits, Cloudflare 52x). Try again
# after these pauses (seconds); None marks the last attempt.
RETRY_STATUS = {429, 500, 502, 503, 504, 520, 521, 522, 523, 524}
RETRY_WAITS = (1.5, 4, None)


async def llm(messages: list[dict], temperature: float = 0.7, max_tokens: int = 300,
              schema: dict | None = None) -> str:
    if not LLM_SYSTEM and messages and messages[0]["role"] == "system":
        # Fold the instructions into the first user turn for models without a system role.
        first, rest = messages[0]["content"], messages[1:]
        if rest and rest[0]["role"] == "user" and isinstance(rest[0]["content"], str):
            rest = [{"role": "user", "content": f"{first}\n\n{rest[0]['content']}"}] + rest[1:]
        else:
            rest = [{"role": "user", "content": first}] + rest
        messages = rest
    if LLM_REASONING:
        # Reasoning tokens count against the limit, so leave room for the thinking too.
        body = {"model": LLM_MODEL, "messages": messages, "reasoning_effort": LLM_REASONING,
                "max_completion_tokens": max_tokens + 4000}
    else:
        body = {"model": LLM_MODEL, "messages": messages, "temperature": temperature, "max_tokens": max_tokens}
    if schema and LLM_JSON:  # the server forces the reply to match this JSON shape
        body["response_format"] = {"type": "json_schema", "json_schema": {"name": "reply", "schema": schema}}
    body.update(LLM_EXTRA)
    headers = {"Authorization": f"Bearer {LLM_KEY}"} if LLM_KEY else {}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(LLM_TIMEOUT, connect=5)) as client:
            for wait in RETRY_WAITS:
                r = await client.post(f"{LLM_BASE_URL}/chat/completions", json=body, headers=headers)
                if r.status_code == 200:
                    text = reply_text(r)
                    if text:
                        return text
                    status = "an empty reply"
                elif r.status_code in RETRY_STATUS:
                    status = f"error {r.status_code}"
                else:
                    break
                if wait is None:
                    break
                print(f"[lingo] AI model gave {status}; retrying in {wait}s")
                await asyncio.sleep(wait)
    except httpx.ConnectError:
        hint = f" Start Ollama and run: ollama pull {LLM_MODEL}" if "localhost" in LLM_BASE_URL else ""
        raise HTTPException(503, "Can't reach the AI model." + hint)
    except httpx.TimeoutException:
        raise HTTPException(504, "The AI model took too long to answer. Try again in a moment.")
    if r.status_code != 200:
        print(f"[lingo] AI model error {r.status_code}: {r.text[:500]}")
    raise HTTPException(502, "The AI model returned an error. Please try again in a moment.")


def reply_text(r: httpx.Response) -> str:
    """The spoken part of a chat reply; logs why when there is none."""
    try:
        choice = r.json()["choices"][0]
        text = choice["message"].get("content") or ""
    except (ValueError, KeyError, IndexError, TypeError):
        print(f"[lingo] AI model sent an unreadable reply: {r.text[:300]}")
        return ""
    # Some open models (Qwen3, DeepSeek-R1) think out loud first; never speak that part.
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    if not text:
        thought = choice["message"].get("reasoning_content") or choice["message"].get("reasoning") or ""
        print(f"[lingo] AI model reply was empty (finish_reason={choice.get('finish_reason')}, "
              f"thinking={len(thought)} chars, usage={r.json().get('usage')})")
    return text


def clean_for_speech(text: str) -> str:
    text = text.replace(END_TOKEN, "")
    text = re.sub(r"\[[^\]]*\]", "", text)  # never read out bracketed notes
    text = re.sub(r"[*_#`>]+", "", text)
    text = re.sub(r"\s+", " ", text)
    return text.strip()


STR_LIST = {"type": "array", "items": {"type": "string"}}
FEEDBACK_SCHEMA = {
    "type": "object",
    "properties": {
        "score": {"type": "integer"},
        "summary": {"type": "string"},
        "strengths": STR_LIST,
        "improvements": STR_LIST,
        "answers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"question": {"type": "string"}, "note": {"type": "string"}},
                "required": ["question", "note"],
            },
        },
    },
    "required": ["score", "summary", "strengths", "improvements", "answers"],
}
TIPS_SCHEMA = {"type": "object", "properties": {"tips": STR_LIST}, "required": ["tips"]}


def parse_json(raw: str):
    match = re.search(r"\{.*\}", raw, flags=re.S)
    try:
        return json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        return None


# ---------------------------------------------------------------- vision ---
#
# Looking at a picture takes this GPU ~10 s, far too slow to do before every reply.
# So the page sends a camera frame while the candidate is still talking, the model
# describes it in the background, and the interviewer gets that description as text.

VISION_TASKS: dict[str, asyncio.Task] = {}

LOOK_PROMPT = """This is a frame from a job candidate's webcam during a video interview.
In one or two short sentences, describe only: whether a person is visible and centred, where they
are looking (at the camera or away), their posture, their facial expression, how well they are lit,
and anything they are holding up to the camera. Never mention their looks, body, age, ethnicity,
gender or clothing. If nobody is visible, say so."""


def valid_image(image: str | None) -> str | None:
    if image and image.startswith("data:image/jpeg;base64,") and len(image) < 600_000:
        return image
    return None


async def look(sid: str, image: str) -> None:
    content = [{"type": "text", "text": LOOK_PROMPT}, {"type": "image_url", "image_url": {"url": image}}]
    try:
        note = await llm([{"role": "user", "content": content}], temperature=0.2, max_tokens=80)
    except (HTTPException, asyncio.CancelledError):
        return
    s = get_session(sid)
    if s and note:
        s.observations.append(clean_for_speech(note))
        save_session(sid, s)
        print(f"[lingo] camera: {s.observations[-1]}")


def start_looking(sid: str, image: str | None) -> bool:
    image = valid_image(image)
    if not (image and VISION):
        return False
    busy = VISION_TASKS.get(sid)
    if busy and not busy.done():
        return False  # still looking at the previous frame; skip this one
    VISION_TASKS[sid] = asyncio.create_task(look(sid, image))
    return True


def stop_looking(sid: str) -> None:
    """The candidate finished answering: the reply matters more than the picture."""
    task = VISION_TASKS.pop(sid, None)
    if task and not task.done():
        task.cancel()


def camera_note(s: Session) -> str:
    if not s.camera_on:
        return "\n[Camera: off]"
    if len(s.observations) > s.used_observations:
        s.used_observations = len(s.observations)
        return f"\n[Camera: {s.observations[-1]}]"
    return ""


# ------------------------------------------------------------------- api ---


class StartRequest(BaseModel):
    role: str = "Software Engineer"
    level: str = "mid-level"
    name: str = ""
    questions: int = 6
    focus: str = ""
    camera: bool = False


@app.post("/api/start")
async def start(req: StartRequest, request: Request):
    limit(request, "start", MAX_STARTS_PER_HOUR)
    s = Session(
        role=req.role.strip()[:80] or "Software Engineer",
        level=req.level[:30],
        name=req.name.strip()[:60],
        total_questions=max(2, min(req.questions, 15)),
        focus=req.focus.strip()[:200],
        camera_on=req.camera and VISION,
    )
    joined = "(The candidate has just joined the video call"
    joined += " with their camera on, so you can see them." if s.camera_on else " with their camera off."
    joined += " Greet them by name if you know it, introduce yourself in one sentence, then ask your first question.)"
    s.messages = [
        {"role": "system", "content": system_prompt(s)},
        {"role": "user", "content": joined},
    ]
    reply = await llm(s.messages)
    s.messages.append({"role": "assistant", "content": reply})
    s.questions_asked = 1
    sid = uuid.uuid4().hex
    save_session(sid, s)
    return {"session_id": sid, "reply": clean_for_speech(reply), "done": False}


class FrameRequest(BaseModel):
    session_id: str
    image: str


@app.post("/api/frame")
async def frame(req: FrameRequest):
    """A camera frame taken while the candidate talks; looked at in the background."""
    s = get_session(req.session_id)
    if not s:
        raise HTTPException(404, "Interview not found.")
    if s.finished or len(s.observations) >= MAX_FRAMES:
        return {"looking": False}
    if not s.camera_on:
        s.camera_on = True
        save_session(req.session_id, s)
    return {"looking": start_looking(req.session_id, req.image)}


@app.post("/api/answer")
async def answer(session_id: str = Form(...), audio: UploadFile = File(...), camera: str = Form("on")):
    s = get_session(session_id)
    if not s:
        raise HTTPException(404, "Interview not found. Please start a new call.")
    if s.finished:
        raise HTTPException(409, "This interview has already ended.")
    stop_looking(session_id)

    data = await audio.read(MAX_AUDIO_BYTES + 1)
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(413, "That answer is too long. Please keep answers under 3 minutes.")
    # Run in a worker thread so the server stays responsive while Whisper works.
    heard = await asyncio.to_thread(transcribe, data)

    if not heard:
        return {"heard": "", "reply": "Sorry, I didn't catch that. Could you say it again?", "done": False, "retry": True}

    s.camera_on = camera == "on" and VISION
    seen = s.used_observations
    note = camera_note(s)
    if s.closing:
        if s.closing_turns + 1 >= CLOSING_TURNS:
            note += ("\n[Time is up: answer briefly if they asked something, then thank them, say goodbye, "
                     "and end with " + END_TOKEN + "]")
    elif s.questions_asked >= s.total_questions + 2:  # hard stop, allows a couple of follow-ups
        note += ("\n[Time is up: thank them for their answers, say that is all your questions, and end with "
                 + END_TOKEN + "]") if COMPANY else (
                 "\n[Time is up: thank the candidate, close the interview, and end with " + END_TOKEN + "]")
    s.messages.append({"role": "user", "content": heard + note})

    try:
        reply = await llm(s.messages)
    except BaseException:
        # No reply came back, so undo this turn: a retry must not add the answer twice.
        s.messages.pop()
        s.used_observations = seen
        raise
    done = END_TOKEN in reply
    if s.closing:
        s.closing_turns += 1
    elif done and COMPANY:
        # The questions are over: before saying goodbye, invite the candidate's own questions.
        reply = reply.replace(END_TOKEN, "").rstrip() + " " + closing_question()
        s.closing, done = True, False
    s.messages.append({"role": "assistant", "content": reply})
    s.questions_asked += 1
    s.finished = done
    save_session(session_id, s)
    return {"heard": heard, "reply": clean_for_speech(reply), "done": done}


class TTSRequest(BaseModel):
    text: str


@app.post("/api/tts")
def tts(req: TTSRequest, request: Request):
    limit(request, "tts", MAX_TTS_PER_HOUR)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wav:
        voice().synthesize_wav(req.text[:2000], wav)
    return Response(buf.getvalue(), media_type="audio/wav")


class EndRequest(BaseModel):
    session_id: str


@app.post("/api/feedback")
async def feedback(req: EndRequest):
    s = get_session(req.session_id)
    if not s:
        raise HTTPException(404, "Interview not found.")
    stop_looking(req.session_id)

    transcript = "\n".join(
        f"{'Interviewer' if m['role'] == 'assistant' else 'Candidate'}: {clean_for_speech(m['content'])}"
        for m in s.messages
        if m["role"] in ("assistant", "user") and not m["content"].startswith("(")
    )
    closing_rule = ""
    if s.closing:
        closing_rule = ("\n- At the end the candidate was invited to ask questions about the company. Do not list "
                        "that part in \"answers\". You may mention in a strength or tip whether their questions "
                        "showed interest in the company.")
    prompt = f"""You are an expert hiring coach. Below is a transcript of a mock interview for a
{s.level} {s.role} role. Give honest, specific, kind feedback to the candidate.

Rules:
- Judge ONLY what the candidate actually said in the transcript. Never invent things they said.
- Skip any question the candidate did not get to answer.
- Give 2 to 4 strengths and 2 to 4 improvements.
- Write to the candidate directly as "you". Never use he, she or their name.{closing_rule}

Reply with ONLY a JSON object with these keys:
- "score": a whole number from 1 to 10 for overall interview performance
- "summary": your overall impression in 2 or 3 sentences
- "strengths": a list of short sentences, each naming something specific they did well
- "improvements": a list of short sentences, each a specific tip they can act on next time
- "answers": a list of objects, one per question they answered, each with keys
  "question" (the question in a few words) and "note" (one sentence on their answer)
Write all of it in your own words about THIS candidate. Never copy these instructions.

Transcript:
{transcript}"""
    raw = await llm([{"role": "user", "content": prompt}], temperature=0.3, max_tokens=1200, schema=FEEDBACK_SCHEMA)
    report = parse_json(raw)
    if isinstance(report, dict):
        for key in ("strengths", "improvements"):
            report[key] = [x for x in report.get(key) or [] if isinstance(x, str) and x.strip(" .")]
        report["on_camera"] = await camera_feedback(s)
    return {"report": report, "raw": raw if report is None else "", "transcript": transcript}


async def camera_feedback(s: Session) -> list[str]:
    """Coach on on-camera presence, from what the camera showed during the call."""
    if not s.observations:
        return []
    notes = "\n".join(f"- {o}" for o in s.observations)
    prompt = f"""During a video interview, these notes were taken about what the candidate's webcam
showed, in order:
{notes}

Coach the candidate on their on-camera presence: eye contact with the camera, posture, facial
expression and energy, and framing and lighting. Base every point on the notes; do not invent.
Never comment on looks, body, age, ethnicity, gender or clothing.

Reply with ONLY a JSON object with one key "tips": a list of 2 to 4 short sentences, each saying
what you noticed and what to do about it. Speak to the candidate as "you", and never mention
"notes" or "frames": talk as if you watched them on the call. Use your own words."""
    try:
        raw = await llm([{"role": "user", "content": prompt}], temperature=0.3, max_tokens=400, schema=TIPS_SCHEMA)
    except HTTPException:
        return []
    tips = (parse_json(raw) or {}).get("tips") or []
    return [t for t in tips if isinstance(t, str) and t.strip(" .")][:4]


@app.get("/api/health")
async def health():
    llm_ok = False
    try:
        headers = {"Authorization": f"Bearer {LLM_KEY}"} if LLM_KEY else {}
        async with httpx.AsyncClient(timeout=5) as client:
            r = await client.get(f"{LLM_BASE_URL}/models", headers=headers)
            ids = [m.get("id", "") for m in r.json().get("data", [])] if r.status_code == 200 else []
            llm_ok = any(i == LLM_MODEL or i.endswith("/" + LLM_MODEL) for i in ids)
            if not llm_ok:
                note = f"{len(ids)} models: {', '.join(sorted(ids))[:3000]}" if ids else f"HTTP {r.status_code}"
                print(f"[lingo] model {LLM_MODEL!r} not offered by {LLM_BASE_URL} ({note})")
    except Exception:  # noqa: BLE001
        pass
    return {"llm": llm_ok, "model": LLM_MODEL, "voice": VOICE_PATH.exists(), "vision": VISION}


class FreshStatic(StaticFiles):
    """Static files the browser always rechecks, so an updated app is never stale."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers["Cache-Control"] = "no-cache"
        return response


app.mount("/static", FreshStatic(directory=ROOT / "static"), name="static")


@app.get("/")
def index():
    return FileResponse(ROOT / "static" / "index.html", headers={"Cache-Control": "no-cache"})


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=os.getenv("LINGO_HOST", "127.0.0.1"), port=int(os.getenv("PORT", 8000)), proxy_headers=True)
