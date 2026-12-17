// Lingo - browser side of the video call.
// Flow: AI speaks -> we listen until you stop talking -> send audio -> AI replies -> repeat.

const $ = (id) => document.getElementById(id);
// Where the Lingo server lives. Empty means "this same site" (running locally); the published
// site sets it in static/config.js.
const API = (window.LINGO_API || "").replace(/\/$/, "");

const SILENCE_MS = 1800;      // pause length that means "I'm done answering"
const MIN_SPEECH_MS = 700;    // ignore coughs / clicks shorter than this
const MAX_ANSWER_MS = 180000; // hard cap of 3 minutes per answer

let stream = null;
let audioCtx = null;
let micAnalyser = null;
let sessionId = null;
let mode = "idle"; // idle | speaking | thinking | listening
let recorder = null;
let chunks = [];
let callStart = 0;
let timerId = null;
let ended = false;
let noiseFloor = 0.01;

// ------------------------------------------------------------- lobby ---

async function initMedia() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 1280, height: 720 },
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch {
      setHealth("Microphone access is needed for the interview. Allow it in the browser and reload.", false);
      $("joinBtn").disabled = true;
      return;
    }
  }
  $("previewVideo").srcObject = stream;
  $("myVideo").srcObject = stream;
  const hasCam = stream.getVideoTracks().length > 0;
  $("previewOff").style.display = hasCam ? "none" : "grid";
  if (!hasCam) $("meTile").classList.add("no-cam");
}

function setHealth(msg, ok) {
  const el = $("healthMsg");
  el.textContent = msg;
  el.className = "health " + (ok ? "good" : "bad");
}

async function checkHealth() {
  try {
    const h = await (await fetch(API + "/api/health")).json();
    if (!h.llm) setHealth(API ? "The interviewer is unavailable right now. Please try again later." : `AI model "${h.model}" isn't running yet. Start Ollama and run: ollama pull ${h.model}`, false);
    else setHealth(`Interviewer ready (${h.model})`, true);
  } catch {
    setHealth("Can't reach the Lingo server.", false);
  }
}

$("setupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = Object.fromEntries(new FormData(e.target));
  form.questions = Number(form.questions);
  $("joinBtn").disabled = true;
  $("joinBtn").textContent = "Joining…";

  audioCtx = new AudioContext(); // created on a click so the browser allows sound
  setupMicMeter();

  show("call");
  $("callTitle").textContent = `${form.role} interview`;
  $("myName").textContent = form.name || "You";
  startTimer();
  setAi("thinking", "Joining…");

  try {
    form.camera = cameraOn();
    const data = await api("/api/start", form);
    sessionId = data.session_id;
    sendFrame(); // Lingo looks at you while it greets you
    await speak(data.reply);
    listen();
  } catch (err) {
    caption("Lingo", err.message);
    setAi("idle", "Error");
  }
});

// ---------------------------------------------------------- the call ---

function setupMicMeter() {
  const src = audioCtx.createMediaStreamSource(stream);
  micAnalyser = audioCtx.createAnalyser();
  micAnalyser.fftSize = 1024;
  src.connect(micAnalyser);
  const buf = new Float32Array(micAnalyser.fftSize);
  const tick = () => {
    micAnalyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length);
    $("micLevel").style.width = Math.min(100, rms * 900) + "%";
    onMicLevel(rms);
    if (!ended) requestAnimationFrame(tick);
  };
  tick();
}

// Voice-activity detection: start counting when you talk, finish after a pause.
let speechStartedAt = 0;
let lastVoiceAt = 0;
let listenStartedAt = 0;
let frameSent = false;

function onMicLevel(rms) {
  if (mode !== "listening") {
    noiseFloor = noiseFloor * 0.98 + Math.min(rms, 0.05) * 0.02;
    return;
  }
  const now = performance.now();
  const threshold = Math.max(0.015, noiseFloor * 3);
  const talking = rms > threshold && micOn();
  $("meTile").classList.toggle("talking", talking);
  avatar.hearUser(talking);

  if (talking) {
    if (!speechStartedAt) speechStartedAt = now;
    lastVoiceAt = now;
    if (!frameSent && now - speechStartedAt > 1500) {
      frameSent = true;
      sendFrame(); // looked at in the background while you keep talking
    }
  } else if (!speechStartedAt) {
    noiseFloor = noiseFloor * 0.98 + Math.min(rms, 0.05) * 0.02;
  }

  const spokeLongEnough = speechStartedAt && lastVoiceAt - speechStartedAt > MIN_SPEECH_MS;
  if (spokeLongEnough && now - lastVoiceAt > SILENCE_MS) finishAnswer();
  else if (now - listenStartedAt > MAX_ANSWER_MS) finishAnswer();
}

function listen() {
  if (ended) return;
  mode = "listening";
  setAi("idle", "Listening to you…");
  speechStartedAt = 0;
  lastVoiceAt = 0;
  listenStartedAt = performance.now();
  frameSent = false;
  chunks = [];
  const audioOnly = new MediaStream(stream.getAudioTracks());
  recorder = new MediaRecorder(audioOnly, { mimeType: pickMime() });
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.start(250);
  $("doneBtn").disabled = false;
}

async function finishAnswer() {
  if (mode !== "listening") return;
  mode = "thinking";
  $("doneBtn").disabled = true;
  $("meTile").classList.remove("talking");
  setAi("thinking", "Thinking…");

  const blob = await new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: recorder.mimeType }));
    recorder.stop();
  });

  try {
    const fd = new FormData();
    fd.append("session_id", sessionId);
    fd.append("audio", blob, "answer.webm");
    fd.append("camera", cameraOn() ? "on" : "off");
    const res = await fetch(API + "/api/answer", { method: "POST", body: fd });
    if (res.status === 404) return interviewLost();
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || "Server error");
    const data = await res.json();
    if (data.heard) caption("You", data.heard, true);
    if (ended) return;
    await speak(data.reply);
    if (data.done) return endCall();
    listen();
  } catch (err) {
    caption("Lingo", "Connection problem: " + err.message + " — please repeat your answer.");
    listen();
  }
}

// The server no longer knows this interview (e.g. it was reset). Don't loop on errors.
function interviewLost() {
  ended = true;
  mode = "idle";
  clearInterval(timerId);
  stream?.getTracks().forEach((t) => t.stop());
  show("report");
  $("reportBody").innerHTML =
    "<p>This interview was lost because the Lingo server was restarted during the call. " +
    "Please start a new interview.</p>";
}

async function speak(text) {
  mode = "speaking";
  caption("Lingo", text);
  setAi("thinking", "Thinking…");
  try {
    const res = await fetch(API + "/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });
    const url = URL.createObjectURL(await res.blob());
    const audio = new Audio(url);
    const src = audioCtx.createMediaElementSource(audio);
    const an = audioCtx.createAnalyser();
    an.fftSize = 1024;
    an.smoothingTimeConstant = 0.3;
    src.connect(an);
    an.connect(audioCtx.destination);
    const buf = new Float32Array(an.fftSize);
    const freq = new Uint8Array(an.frequencyBinCount);
    const hz = audioCtx.sampleRate / an.fftSize; // width of one frequency bin
    const band = (lo, hi) => {
      let sum = 0;
      for (let i = Math.floor(lo / hz); i < Math.min(freq.length, hi / hz); i++) sum += freq[i];
      return sum;
    };
    setAi("talking", "Speaking");
    await new Promise((resolve) => {
      let live = true;
      const anim = () => {
        if (!live) return;
        // Lip sync: loudness opens the jaw; a lot of high-frequency sound ("s", "ee") widens
        // the mouth, mostly low sound ("o", "oo") makes it rounder.
        an.getFloatTimeDomainData(buf);
        an.getByteFrequencyData(freq);
        let s = 0;
        for (const v of buf) s += v * v;
        const rms = Math.sqrt(s / buf.length);
        const low = band(150, 1000), high = band(2500, 8000);
        const bright = high / (low + high + 1);
        avatar.setMouth(Math.min(1, Math.max(0, (rms - 0.012) * 3.2)), 0.82 + bright * 0.6);
        requestAnimationFrame(anim);
      };
      audio.onended = audio.onerror = () => { live = false; resolve(); };
      audio.play().then(anim, resolve);
    });
    URL.revokeObjectURL(url);
  } finally {
    avatar.setMouth(0, 1);
    setAi("idle", "");
  }
}

async function endCall() {
  if (ended) return;
  ended = true;
  mode = "idle";
  clearInterval(timerId);
  if (recorder && recorder.state !== "inactive") recorder.stop();
  stream?.getTracks().forEach((t) => t.stop());
  show("report");
  if (!sessionId) {
    $("reportBody").innerHTML = "<p class='muted'>The interview didn't start, so there's no feedback.</p>";
    return;
  }
  try {
    const data = await api("/api/feedback", { session_id: sessionId });
    $("transcriptText").textContent = data.transcript;
    renderReport(data);
  } catch (err) {
    $("reportBody").innerHTML = `<p class="muted">Couldn't create feedback: ${esc(err.message)}</p>`;
  }
}

function renderReport({ report, raw }) {
  if (!report) {
    $("reportBody").innerHTML = `<pre style="white-space:pre-wrap">${esc(raw)}</pre>`;
    return;
  }
  const list = (items) => `<ul>${(items || []).map((i) => `<li>${esc(i)}</li>`).join("")}</ul>`;
  $("reportBody").innerHTML = `
    <div class="score"><b>${esc(String(report.score ?? "–"))}</b><span class="muted">/ 10</span></div>
    <p>${esc(report.summary || "")}</p>
    <h3>What went well</h3>${list(report.strengths)}
    <h3>What to improve</h3>${list(report.improvements)}
    ${report.on_camera?.length ? `<h3>On camera</h3>${list(report.on_camera)}` : ""}
    <h3>Answer by answer</h3>
    ${(report.answers || []).map((a) => `<div class="qa"><div>${esc(a.question)}</div><div class="muted">${esc(a.note)}</div></div>`).join("")}`;
}

// ---------------------------------------------------------- controls ---

$("doneBtn").onclick = () => finishAnswer();
$("endBtn").onclick = () => endCall();
$("micBtn").onclick = () => {
  const t = stream.getAudioTracks()[0];
  t.enabled = !t.enabled;
  $("micBtn").classList.toggle("off", !t.enabled);
};
$("camBtn").onclick = () => {
  const t = stream.getVideoTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $("camBtn").classList.toggle("off", !t.enabled);
  $("meTile").classList.toggle("no-cam", !t.enabled);
};

// ----------------------------------------------------------- helpers ---

function micOn() {
  return stream.getAudioTracks()[0]?.enabled;
}
function setAi(state, label) {
  avatar.setState(state === "talking" ? "speaking" : state === "thinking" ? "thinking" : mode === "listening" ? "listening" : "idle");
  $("aiTile").classList.toggle("talking", state === "talking");
  $("aiTile").classList.toggle("thinking", state === "thinking");
  $("aiState").textContent = label;
  $("aiState").style.display = label ? "" : "none";
}
function caption(who, text, me = false) {
  $("captions").innerHTML = `<span class="who ${me ? "me" : ""}">${esc(who)}:</span>${esc(text)}`;
}
function show(id) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.toggle("active", s.id === id));
}
function startTimer() {
  callStart = Date.now();
  timerId = setInterval(() => {
    const s = Math.floor((Date.now() - callStart) / 1000);
    $("timer").textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }, 1000);
}
function cameraOn() {
  const track = stream?.getVideoTracks()[0];
  return !!track && track.enabled && track.readyState === "live";
}

// Send one camera frame for Lingo to look at. Fire and forget: never slows the call down.
function sendFrame() {
  const image = snapshot();
  if (!image || !sessionId || ended) return;
  fetch(API + "/api/frame", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, image }),
  }).catch(() => {});
}

// One small JPEG from your camera. Empty if the camera is off.
function snapshot() {
  const v = $("myVideo");
  if (!cameraOn() || v.readyState < 2 || !v.videoWidth) return "";
  const w = 512;
  const h = Math.round((v.videoHeight / v.videoWidth) * w);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  c.getContext("2d").drawImage(v, 0, 0, w, h);
  return c.toDataURL("image/jpeg", 0.72);
}

function pickMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}
async function api(path, body) {
  const res = await fetch(API + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.detail || "Server error");
  return data;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

const avatar = new LingoAvatar($("aiTile"));
initMedia();
checkHealth();
