// Lingo's realistic face: a photo of an AI-generated person, brought to life on the GPU (WebGL).
// Every frame a small shader reshapes the photo: the jaw drops with the voice (and the inside of
// the mouth is painted in), the eyelids slide down to blink, the eyes glance, brows lift, and the
// head tilts and nods. The background stays still. Falls back to the cartoon face if WebGL or the
// photo is missing. Same API as the cartoon: setState, setMouth, hearUser.

(function () {
  const FACE_URL = "/static/avatar/face.jpg";
  const POINTS_URL = "/static/avatar/face.json";
  // Short video loops made from the same photo (Google Flow, Omni). Each starts and ends on the
  // photo itself, so they can hand over to the live, lip-synced photo with only a brief fade.
  // Missing files are simply skipped.
  // While Lingo talks, a clip of her talking plays (muted) under the real voice; without that
  // file the photo itself lip-syncs to the voice.
  const CLIPS = {
    listening: "/static/avatar/listening.mp4",
    thinking: "/static/avatar/thinking.mp4",
    talking: "/static/avatar/talking.mp4",
  };
  const CLIP_FOR = { idle: "listening", listening: "listening", thinking: "thinking", speaking: "talking" };
  // The part of a clip to repeat, in seconds. The talking clip speaks from 0.5 s to 6.3 s and is
  // silent after that, so while Lingo talks only the speaking part plays.
  const CLIP_RANGE = { talking: [0.4, 6.3] };

  const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

  const FRAG = `
precision highp float;
uniform sampler2D uTex;
uniform vec2 uView, uImg, uOffset;
uniform float uScale;

uniform vec3 uLine;        // inner lip line: y = a*(x-cx)^2 + b*(x-cx) + cy, stored as (a, b, cy)
uniform vec2 uMouthC;      // mouth centre
uniform float uMouthHW;    // half mouth width
uniform float uChinY, uFaceH, uFaceW;
uniform float uOpen;       // jaw drop in image pixels
uniform float uWide;       // 0.8 round .. 1.2 wide

uniform vec4 uEyeL, uEyeR; // centre x, centre y, half width, opening height
uniform float uBlink;      // 0 open .. 1 closed
uniform vec2 uEyeSlope;    // tilt of each eye (left, right)
uniform vec2 uGaze;        // pixels
uniform vec2 uBrowL, uBrowR;
uniform float uBrowUp;     // pixels

uniform vec2 uHeadC, uHeadR, uPivot, uShift;
uniform float uRot, uBreath;

vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c*v.x - s*v.y, s*v.x + c*v.y); }

float lineY(float x) { float d = x - uMouthC.x; return uLine.x*d*d + uLine.y*d + uLine.z; }

// How far the lower lip drops at this x: a smooth bump, zero at the mouth corners.
float hole(float x) {
  float d = (x - uMouthC.x) / (uMouthHW * (0.92 + 0.12 * (uWide - 1.0)));
  float k = clamp(1.0 - d*d, 0.0, 1.0);
  return uOpen * k * k;
}

vec2 eye(vec2 s, vec4 e) {
  // Glance: move what's inside the eye opening a little.
  vec2 r = (s - e.xy) / vec2(e.z * 0.95, e.w * 0.75);
  float inside = 1.0 - smoothstep(0.45, 1.0, length(r));
  s -= uGaze * inside * (1.0 - uBlink);
  return s;
}

// Blink: paint the upper eyelid down over the eye, with a lash line on its edge.
vec3 lid(vec3 col, vec2 q, vec4 e, float slope) {
  float L = e.w;
  float ex = (q.x - e.x) / (e.z * 1.2);
  if (uBlink < 0.02 || abs(ex) > 1.0) return col;
  float mid = e.y + slope * (q.x - e.x);              // the eye's centre line (eyes tilt)
  float hh = L * 0.58 * sqrt(1.0 - ex * ex) + 0.8;    // half height of the opening here
  float top = mid - hh - L * 0.32;                     // a little above, to cover the open lashes
  float edge = mix(top, mid + hh, uBlink);             // where the lid has come down to
  float y = q.y;
  float m = smoothstep(top - L * 0.12, top + L * 0.12, y) * (1.0 - smoothstep(edge - 0.7, edge + 0.7, y));
  m *= (1.0 - smoothstep(0.8, 1.0, abs(ex))) * smoothstep(0.02, 0.25, uBlink);
  // The skin just under the eye is light and even; borrow it for the closed lid, with a soft
  // shadow up at the crease so it melts into the skin above.
  vec2 skinAt = vec2(q.x, mid + hh + L * 0.6 + (y - top) * 0.25);
  vec3 skin = texture2D(uTex, skinAt / uImg).rgb;
  skin *= 0.95 * mix(0.84, 1.0, smoothstep(top, top + L * 0.45, y)) * mix(1.0, 0.94, smoothstep(edge - L * 0.3, edge, y));
  col = mix(col, skin, m);
  // Lashes along the lid edge, darker in the middle of the eye.
  float lash = exp(-pow((y - edge) / (L * 0.075), 2.0)) * (1.0 - smoothstep(0.7, 1.0, abs(ex)));
  col *= 1.0 - 0.6 * lash * smoothstep(0.15, 0.5, uBlink);
  return col;
}

vec2 brow(vec2 s, vec2 b) {
  vec2 r = (s - b) / vec2(uFaceW * 0.22, uFaceH * 0.12);
  s.y += uBrowUp * exp(-dot(r, r) * 1.4);
  return s;
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uView.y - gl_FragCoord.y);
  vec2 p = (frag - uOffset) / uScale;          // position in the photo

  // Head: tilt and nod around the neck, fading out into the background.
  float hd = length((p - uHeadC) / uHeadR);
  float hw = 1.0 - smoothstep(0.85, 1.55, hd);
  vec2 q = uPivot + rot(p - uPivot - uShift * hw, -uRot * hw);

  // Breathing: shoulders rise and fall a little.
  q.y += uBreath * smoothstep(uChinY, uChinY + uFaceH * 0.7, q.y);

  vec4 col;
  float ly = lineY(q.x);
  float below = q.y - ly;
  float h = hole(q.x);

  // Jaw: below the lip line everything moves down. Right at the lips it follows the mouth
  // opening; by the chin it is a wider, whole-jaw drop; under the chin it fades out.
  float span = uChinY - uMouthC.y;
  float dxj = (q.x - uMouthC.x) / (uFaceW * 0.42);
  float jaw = uOpen * exp(-dxj * dxj * 1.6);
  float t = smoothstep(0.0, span, below - h);
  float D = mix(h, max(h, jaw), t) * (1.0 - smoothstep(span * 1.05, span * 2.2, below));
  vec2 s = q;
  if (below > h) s.y -= D;

  // Wider or rounder lips.
  float my = (q.y - ly) / (uMouthHW * 0.8);
  float wm = exp(-my * my * 1.2) * (1.0 - smoothstep(uMouthHW * 0.7, uMouthHW * 2.0, abs(q.x - uMouthC.x)));
  s.x -= (q.x - uMouthC.x) * (uWide - 1.0) * 0.22 * wm * clamp(uOpen / 6.0, 0.0, 1.0);

  s = eye(s, uEyeL);
  s = eye(s, uEyeR);
  s = brow(s, uBrowL);
  s = brow(s, uBrowR);

  col = texture2D(uTex, s / uImg);
  col.rgb = lid(col.rgb, q, uEyeL, uEyeSlope.x);
  col.rgb = lid(col.rgb, q, uEyeR, uEyeSlope.y);

  // Inside of the open mouth.
  if (h > 0.4 && below > -1.0 && below < h + 1.0) {
    float edge = smoothstep(-0.6, 0.6, below) * (1.0 - smoothstep(h - 0.6, h + 0.6, below));
    float ty = clamp(below / h, 0.0, 1.0);                 // 0 under the top lip .. 1 at the bottom lip
    float ex = abs(q.x - uMouthC.x) / uMouthHW;
    vec3 c = mix(vec3(0.30, 0.10, 0.10), vec3(0.10, 0.03, 0.03), smoothstep(0.1, 0.8, ex) * 0.6 + 0.3);
    float teethH = min(0.42, (uFaceH * 0.028) / max(h, 1.0));
    float teeth = (1.0 - smoothstep(teethH * 0.75, teethH, ty)) * (1.0 - smoothstep(0.45, 0.8, ex));
    c = mix(c, vec3(0.88, 0.85, 0.80) * (1.0 - 0.25 * ex), teeth * smoothstep(3.0, 8.0, h));
    float tongue = smoothstep(0.6, 0.95, ty) * (1.0 - smoothstep(0.3, 0.7, ex));
    c = mix(c, vec3(0.62, 0.27, 0.27), tongue * 0.7 * smoothstep(6.0, 14.0, h));
    c *= mix(0.75, 1.0, smoothstep(0.0, 0.25, ty));        // shadow under the upper lip
    col.rgb = mix(col.rgb, c, edge);
  }
  gl_FragColor = col;
}`;

  const lerp = (a, b, t) => a + (b - a) * t;

  class PhotoAvatar {
    constructor(host) {
      this.host = host;
      this.state = "idle";
      this.target = { open: 0, width: 1 };
      this.cur = { open: 0, width: 1, brow: 0, gaze: [0, 0], rot: 0, shift: [0, 0] };
      this.nextBlink = performance.now() + 1800;
      this.blinkT = -1;
      this.nextGlance = performance.now() + 1500;
      this.glance = [0, 0];
      this.userTalking = false;
      this.userTalkSince = 0;
      this.nodT = -1;
      this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.fallback = null;
      this.ready = this.init().catch((err) => {
        console.warn("Photo avatar unavailable, using the drawn one:", err);
        this.canvas?.remove();
        this.fallback = new window.LingoCartoon(host);
        this.fallback.setState(this.state);
      });
    }

    setState(s) {
      this.state = s;
      this.showClip(CLIP_FOR[s] || null);
      if (s !== "speaking") this.target = { open: 0, width: 1 };
      this.fallback?.setState(s);
    }

    setMouth(open, width) {
      this.target.open = open;
      this.target.width = width;
      this.fallback?.setMouth(open, width);
    }

    hearUser(talking) {
      this.fallback?.hearUser(talking);
      const now = performance.now();
      if (talking && !this.userTalking) this.userTalkSince = now;
      if (!talking && this.userTalking && now - this.userTalkSince > 1200 && this.nodT < 0) this.nodT = now;
      this.userTalking = talking;
    }

    // Play the loop for this state over the photo, or fade back to the live photo (null).
    showClip(name) {
      if (!this.videos || name === this.clipName) return;
      const old = this.videos[this.clipName];
      this.clipName = name;
      if (old) {
        old.classList.remove("on");
        setTimeout(() => { if (!old.classList.contains("on")) old.pause(); }, 400);
      }
      const v = this.videos[name];
      if (!v) return;
      v.currentTime = (CLIP_RANGE[name] || [0])[0];
      // Show it only once a frame is really on screen, so the photo never flashes to black.
      const reveal = () => { if (this.clipName === name) v.classList.add("on"); };
      if (v.readyState >= 2) v.play().then(reveal, () => {});
      else v.addEventListener("canplay", () => v.play().then(reveal, () => {}), { once: true });
    }

    makeClips() {
      this.videos = {};
      if (this.reduced) return;
      for (const [name, url] of Object.entries(CLIPS)) {
        const v = document.createElement("video");
        v.className = "av-clip";
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.preload = "auto";
        v.setAttribute("aria-hidden", "true");
        v.src = url;
        v.addEventListener("error", () => { v.remove(); this.videos[name] = null; }, { once: true });
        const range = CLIP_RANGE[name];
        if (range) v.addEventListener("timeupdate", () => { if (v.currentTime > range[1]) v.currentTime = range[0]; });
        this.canvas.after(v);
        this.videos[name] = v;
      }
    }

    async init() {
      const [img, data] = await Promise.all([
        new Promise((ok, fail) => {
          const i = new Image();
          i.onload = () => ok(i);
          i.onerror = () => fail(new Error("no face photo"));
          i.src = FACE_URL;
        }),
        fetch(POINTS_URL).then((r) => {
          if (!r.ok) throw new Error("no face points");
          return r.json();
        }),
      ]);

      const canvas = document.createElement("canvas");
      canvas.className = "av-photo";
      this.host.prepend(canvas);
      this.canvas = canvas;
      const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: false });
      if (!gl) throw new Error("no WebGL");
      this.gl = gl;

      const sh = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);
      this.u = new Proxy({}, { get: (c, k) => (k in c ? c[k] : (c[k] = gl.getUniformLocation(prog, "u" + k))) });

      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, "aPos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
      for (const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) gl.texParameteri(gl.TEXTURE_2D, k, v);

      this.setupFace(data);
      this.makeClips();
      const s = this.state;
      this.state = null;
      this.setState(s);
      this.tick = this.tick.bind(this);
      requestAnimationFrame(this.tick);
    }

    // Turn the measured landmark points into the shapes the shader needs.
    setupFace(data) {
      const P = data.points;
      const gl = this.gl, u = this.u;
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

      const lipMid = mid(P.lip_inner_top, P.lip_inner_bottom);
      const L = P.mouth_left, R = P.mouth_right;
      const cx = lipMid[0];
      // Parabola through both corners and the centre of the lips.
      const dl = L[0] - cx, dr = R[0] - cx;
      const yl = L[1] - lipMid[1], yr = R[1] - lipMid[1];
      const a = (yl / dl - yr / dr) / (dl - dr);
      const b = yl / dl - a * dl;
      const faceH = P.chin[1] - P.forehead[1];
      const faceW = P.cheek_right[0] - P.cheek_left[0];

      const eye = (outer, inner, top, bottom) => {
        const c = mid(outer, inner);
        return [c[0], (top[1] + bottom[1]) / 2, dist(outer, inner) / 2, Math.max(4, bottom[1] - top[1])];
      };

      this.face = { faceH, faceW, maxOpen: faceH * 0.085, centreX: P.nose_tip[0], img: [data.width, data.height] };
      gl.uniform2f(u.Img, data.width, data.height);
      gl.uniform3f(u.Line, a, b, lipMid[1]);
      gl.uniform2f(u.MouthC, cx, lipMid[1]);
      gl.uniform1f(u.MouthHW, dist(L, R) / 2);
      gl.uniform1f(u.ChinY, P.chin[1]);
      gl.uniform1f(u.FaceH, faceH);
      gl.uniform1f(u.FaceW, faceW);
      gl.uniform4f(u.EyeL, ...eye(P.eyeL_outer, P.eyeL_inner, P.eyeL_top, P.eyeL_bottom));
      gl.uniform4f(u.EyeR, ...eye(P.eyeR_outer, P.eyeR_inner, P.eyeR_top, P.eyeR_bottom));
      const slope = (a, b) => (b[1] - a[1]) / (b[0] - a[0]);
      gl.uniform2f(u.EyeSlope, slope(P.eyeL_outer, P.eyeL_inner), slope(P.eyeR_inner, P.eyeR_outer));
      gl.uniform2f(u.BrowL, ...P.browL);
      gl.uniform2f(u.BrowR, ...P.browR);
      gl.uniform2f(u.HeadC, P.nose_tip[0], P.forehead[1] + faceH * 0.42);
      gl.uniform2f(u.HeadR, faceW * 0.78, faceH * 0.82);
      gl.uniform2f(u.Pivot, P.chin[0], P.chin[1] + faceH * 0.25);
    }

    resize() {
      const c = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.round(c.clientWidth * dpr));
      const h = Math.max(1, Math.round(c.clientHeight * dpr));
      if (c.width === w && c.height === h) return;
      c.width = w;
      c.height = h;
      const gl = this.gl, u = this.u;
      const [iw, ih] = this.face.img;
      gl.viewport(0, 0, w, h);
      // Cover the tile, keeping the face centred when the tile is narrower than the photo.
      const s = Math.max(w / iw, h / ih);
      const ox = Math.min(0, Math.max(w - iw * s, w / 2 - this.face.centreX * s));
      gl.uniform2f(u.View, w, h);
      gl.uniform1f(u.Scale, s);
      gl.uniform2f(u.Offset, ox, (h - ih * s) / 2);
      // Lay the video loops over the photo with exactly the same scale and position.
      for (const v of Object.values(this.videos || {})) {
        if (!v) continue;
        Object.assign(v.style, {
          left: `${ox / dpr}px`, top: `${(h - ih * s) / 2 / dpr}px`,
          width: `${(iw * s) / dpr}px`, height: `${(ih * s) / dpr}px`,
        });
      }
    }

    tick(now) {
      if (!this.canvas.isConnected) return;
      const range = CLIP_RANGE[this.clipName], clip = this.videos?.[this.clipName];
      if (range && clip && clip.currentTime > range[1]) clip.currentTime = range[0];
      this.resize();
      const c = this.cur, s = this.state, t = now / 1000, F = this.face;
      const m = this.reduced ? 0 : 1;

      let brow = 0, gaze = this.glance, rot = 0, shift = [0, 0];
      if (s === "listening") { brow = F.faceH * 0.012; rot = 0.025; gaze = [0, 0]; }
      if (s === "thinking") { brow = F.faceH * 0.008; rot = -0.03; gaze = [F.faceW * 0.012, -F.faceH * 0.006]; shift = [0, -F.faceH * 0.01]; }
      if (s === "speaking") { brow = this.target.open * F.faceH * 0.014; gaze = gaze.map((v) => v * 0.5); }

      const k = this.target.open > c.open ? 0.5 : 0.28;
      c.open = lerp(c.open, this.target.open, k);
      c.width = lerp(c.width, this.target.width, 0.3);
      c.brow = lerp(c.brow, brow, 0.1);
      c.rot = lerp(c.rot, rot, 0.04);
      c.gaze = [lerp(c.gaze[0], gaze[0], 0.25), lerp(c.gaze[1], gaze[1], 0.25)];
      c.shift = [lerp(c.shift[0], shift[0], 0.05), lerp(c.shift[1], shift[1], 0.05)];

      if (now > this.nextGlance) {
        this.glance = Math.random() < 0.65 ? [0, 0] : [(Math.random() - 0.5) * F.faceW * 0.02, (Math.random() - 0.5) * F.faceH * 0.008];
        this.nextGlance = now + 1000 + Math.random() * 2800;
      }

      let blink = 0;
      if (now > this.nextBlink && this.blinkT < 0) this.blinkT = now;
      if (this.blinkT >= 0) {
        const p = (now - this.blinkT) / 190;
        blink = p < 1 ? Math.sin(p * Math.PI) : 0;
        if (p >= 1) {
          this.blinkT = -1;
          this.nextBlink = now + 2200 + Math.random() * 3800;
        }
      }

      let nod = 0;
      if (this.nodT >= 0) {
        const p = (now - this.nodT) / 800;
        nod = p < 1 ? Math.sin(p * Math.PI * 2) * F.faceH * 0.018 * (1 - p) : 0;
        if (p >= 1) this.nodT = -1;
      }

      const sway = (Math.sin(t * 0.6) * 0.012 + Math.sin(t * 1.7) * 0.004) * m;
      const talkMove = s === "speaking" ? c.open * F.faceH * 0.006 : 0;
      const gl = this.gl, u = this.u;
      gl.uniform1f(u.Open, c.open * F.maxOpen);
      gl.uniform1f(u.Wide, c.width);
      gl.uniform1f(u.Blink, blink);
      gl.uniform2f(u.Gaze, c.gaze[0] * m, c.gaze[1] * m);
      gl.uniform1f(u.BrowUp, c.brow * m);
      gl.uniform1f(u.Rot, (c.rot + sway) * m);
      gl.uniform2f(u.Shift, c.shift[0] * m + Math.sin(t * 0.45) * F.faceW * 0.006 * m, (c.shift[1] + nod + talkMove) * m);
      gl.uniform1f(u.Breath, Math.sin(t * 1.5) * F.faceH * 0.006 * m);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      requestAnimationFrame(this.tick);
    }
  }

  window.LingoAvatar = PhotoAvatar;
})();
