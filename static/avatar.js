// Lingo's face: an illustrated interviewer drawn in SVG and animated in code.
// States: idle | listening | thinking | speaking. While speaking, the mouth follows the voice.

(function () {
  const NS = "http://www.w3.org/2000/svg";

  const SVG = `
<svg viewBox="0 0 640 480" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
  <defs>
    <linearGradient id="av-wall" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#3a4152"/><stop offset="1" stop-color="#232733"/>
    </linearGradient>
    <radialGradient id="av-window" cx="0.5" cy="0.5" r="0.5">
      <stop offset="0" stop-color="#8fa3c4" stop-opacity=".55"/><stop offset="1" stop-color="#8fa3c4" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="av-skin" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#e2ad88"/><stop offset="1" stop-color="#d49a74"/>
    </linearGradient>
    <linearGradient id="av-coat" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#34436a"/><stop offset="1" stop-color="#26314f"/>
    </linearGradient>
    <filter id="av-blur" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="10"/></filter>
    <clipPath id="av-eyeL"><ellipse cx="285" cy="198" rx="13" ry="9"/></clipPath>
    <clipPath id="av-eyeR"><ellipse cx="355" cy="198" rx="13" ry="9"/></clipPath>
    <clipPath id="av-mouthClip"><path id="av-mouthClipPath" d=""/></clipPath>
  </defs>

  <!-- Room behind, out of focus like a real webcam -->
  <rect width="640" height="480" fill="url(#av-wall)"/>
  <g filter="url(#av-blur)">
    <rect x="30" y="40" width="170" height="250" rx="6" fill="#5d6a85" opacity=".5"/>
    <ellipse cx="115" cy="150" rx="140" ry="150" fill="url(#av-window)"/>
    <rect x="470" y="70" width="150" height="10" fill="#4a4136"/>
    <rect x="480" y="40" width="18" height="30" fill="#7a5c48"/>
    <rect x="502" y="46" width="14" height="24" fill="#566a8a"/>
    <rect x="520" y="36" width="20" height="34" fill="#8a7a5a"/>
    <rect x="470" y="150" width="150" height="10" fill="#4a4136"/>
    <rect x="486" y="118" width="24" height="32" fill="#6b4f5a"/>
    <rect x="514" y="124" width="16" height="26" fill="#4f6b5d"/>
    <ellipse cx="575" cy="330" rx="60" ry="90" fill="#2f4a3d"/>
  </g>

  <g id="av-body">
    <!-- Neck and shoulders -->
    <path d="M286 262 L354 262 L360 332 L280 332 Z" fill="#c78d68"/>
    <path d="M120 480 C130 392 196 350 286 326 L354 326 C444 350 510 392 520 480 Z" fill="url(#av-coat)"/>
    <path d="M286 326 L320 396 L354 326 Z" fill="#f1efe9"/>
    <path d="M286 326 L304 368 L282 372 Z M354 326 L336 368 L358 372 Z" fill="#e2dfd6"/>
    <path d="M286 326 C262 362 246 412 236 480 L282 480 L318 414 L300 374 Z" fill="#212b46"/>
    <path d="M354 326 C378 362 394 412 404 480 L358 480 L322 414 L340 374 Z" fill="#212b46"/>

    <g id="av-head">
      <!-- Hair behind the head -->
      <ellipse cx="320" cy="172" rx="96" ry="92" fill="#2a1c16"/>
      <!-- Ears -->
      <ellipse cx="240" cy="206" rx="12" ry="20" fill="#d39a74"/>
      <ellipse cx="400" cy="206" rx="12" ry="20" fill="#d39a74"/>
      <!-- Face -->
      <path d="M242 188 C242 116 398 116 398 188 C398 258 360 300 320 302 C280 300 242 258 242 188 Z" fill="url(#av-skin)"/>
      <!-- Hair in front -->
      <path d="M234 196 C222 120 276 82 330 86 C390 90 420 136 406 196 C400 160 380 132 344 124
               C318 140 280 146 258 160 C246 170 238 182 234 196 Z" fill="#2a1c16"/>
      <path d="M300 100 C330 92 372 104 390 132" stroke="#4a3329" stroke-width="4" fill="none" stroke-linecap="round" opacity=".6"/>
      <!-- Cheeks -->
      <ellipse cx="268" cy="238" rx="16" ry="9" fill="#e0866e" opacity=".22"/>
      <ellipse cx="372" cy="238" rx="16" ry="9" fill="#e0866e" opacity=".22"/>
      <!-- Eyebrows -->
      <path id="av-browL" d="M266 172 Q284 161 303 169" stroke="#2a1c16" stroke-width="5.5" fill="none" stroke-linecap="round"/>
      <path id="av-browR" d="M337 169 Q356 161 374 172" stroke="#2a1c16" stroke-width="5.5" fill="none" stroke-linecap="round"/>
      <!-- Eyes -->
      <g id="av-eyes">
        <g id="av-eyeLg">
          <ellipse cx="285" cy="198" rx="13" ry="9" fill="#fbfaf7"/>
          <g clip-path="url(#av-eyeL)"><g class="av-iris">
            <circle cx="285" cy="198" r="7" fill="#5a3b2a"/><circle cx="285" cy="198" r="3.4" fill="#141010"/>
            <circle cx="287.5" cy="195.5" r="1.7" fill="#fff"/>
          </g></g>
        </g>
        <g id="av-eyeRg">
          <ellipse cx="355" cy="198" rx="13" ry="9" fill="#fbfaf7"/>
          <g clip-path="url(#av-eyeR)"><g class="av-iris">
            <circle cx="355" cy="198" r="7" fill="#5a3b2a"/><circle cx="355" cy="198" r="3.4" fill="#141010"/>
            <circle cx="357.5" cy="195.5" r="1.7" fill="#fff"/>
          </g></g>
        </g>
        <path d="M271 195 Q285 186 299 195 M341 195 Q355 186 369 195" stroke="#2a1c16" stroke-width="2.5" fill="none" stroke-linecap="round"/>
      </g>
      <!-- Glasses -->
      <g stroke="#17171b" stroke-width="3.5" fill="rgba(255,255,255,.05)">
        <rect x="258" y="179" width="54" height="40" rx="14"/>
        <rect x="328" y="179" width="54" height="40" rx="14"/>
        <path d="M312 195 Q320 189 328 195 M258 192 L243 188 M382 192 L397 188" fill="none"/>
      </g>
      <!-- Nose -->
      <path d="M318 206 Q312 230 320 238 Q326 241 332 236" stroke="#b97d5c" stroke-width="3" fill="none" stroke-linecap="round"/>
      <!-- Mouth (shape is set from code every frame) -->
      <g id="av-mouth">
        <path id="av-lipsFill" fill="#b4645a"/>
        <path id="av-mouthIn" fill="#4a1d22"/>
        <g id="av-inside" clip-path="url(#av-mouthClip)">
          <rect id="av-teeth" x="290" y="250" width="60" height="9" rx="3" fill="#f5f0e8"/>
          <ellipse id="av-tongue" cx="320" cy="282" rx="16" ry="8" fill="#c05a5c"/>
        </g>
        <path id="av-lips" fill="none" stroke="#b4645a" stroke-width="3.5" stroke-linejoin="round"/>
      </g>
    </g>
  </g>
</svg>`;

  const lerp = (a, b, t) => a + (b - a) * t;

  class Avatar {
    constructor(host) {
      host.insertAdjacentHTML("afterbegin", `<div class="av">${SVG}</div>`);
      const q = (id) => host.querySelector("#av-" + id);
      this.el = {
        body: q("body"), head: q("head"), browL: q("browL"), browR: q("browR"),
        eyeL: q("eyeLg"), eyeR: q("eyeRg"), irises: host.querySelectorAll(".av-iris"),
        mouthIn: q("mouthIn"), lips: q("lips"), lipsFill: q("lipsFill"), inside: q("inside"), clip: q("mouthClipPath"),
        teeth: q("teeth"), tongue: q("tongue"),
      };
      this.state = "idle";
      this.target = { open: 0, width: 1 }; // set by speech
      this.cur = { open: 0, width: 1, smile: 0.5, brow: 0, look: [0, 0], tilt: 0, nod: 0 };
      this.nextBlink = performance.now() + 2000;
      this.blinkT = -1;
      this.nextGlance = performance.now() + 1500;
      this.glance = [0, 0];
      this.userTalking = false;
      this.userTalkSince = 0;
      this.nodT = -1;
      this.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.tick = this.tick.bind(this);
      requestAnimationFrame(this.tick);
    }

    setState(s) {
      this.state = s;
      if (s !== "speaking") this.target = { open: 0, width: 1 };
    }

    // open: 0..1 how wide the jaw is; width: ~0.8 (round "oo") .. 1.2 (wide "ee"/"s")
    setMouth(open, width) {
      this.target.open = open;
      this.target.width = width;
    }

    // Called with the candidate's mic activity, so Lingo nods along while listening.
    hearUser(talking) {
      const now = performance.now();
      if (talking && !this.userTalking) this.userTalkSince = now;
      if (!talking && this.userTalking && now - this.userTalkSince > 1200 && this.nodT < 0) this.nodT = now;
      this.userTalking = talking;
    }

    tick(now) {
      const c = this.cur;
      const s = this.state;
      const t = now / 1000;

      // What each state wants the face to do.
      let smile = 0.5, brow = 0, look = this.glance, tilt = 0;
      if (s === "listening") { smile = 0.75; brow = 2.5; tilt = 3; look = [0, 0]; }
      if (s === "thinking") { smile = 0.2; brow = 1; tilt = -4; look = [4, -4.5]; }
      if (s === "speaking") { smile = 0.55; brow = this.target.open * 4; look = this.glance.map((v) => v * 0.5); }

      // Mouth: open fast, close a little slower, like a real jaw.
      const k = this.target.open > c.open ? 0.55 : 0.3;
      c.open = lerp(c.open, this.target.open, k);
      c.width = lerp(c.width, this.target.width, 0.3);
      c.smile = lerp(c.smile, smile, 0.08);
      c.brow = lerp(c.brow, brow, 0.12);
      c.tilt = lerp(c.tilt, tilt, 0.05);
      c.look = [lerp(c.look[0], look[0], 0.2), lerp(c.look[1], look[1], 0.2)];

      // Small eye movements now and then, like a person looking at a screen.
      if (now > this.nextGlance) {
        this.glance = Math.random() < 0.6 ? [0, 0] : [(Math.random() - 0.5) * 5, (Math.random() - 0.5) * 3];
        this.nextGlance = now + 900 + Math.random() * 2600;
      }

      // Blink every few seconds.
      let lid = 1;
      if (now > this.nextBlink && this.blinkT < 0) this.blinkT = now;
      if (this.blinkT >= 0) {
        const p = (now - this.blinkT) / 160;
        lid = p < 1 ? Math.abs(1 - p * 2) * 0.9 + 0.1 : 1;
        if (p >= 1) {
          this.blinkT = -1;
          this.nextBlink = now + 2200 + Math.random() * 3500;
        }
      }

      // A nod when the candidate finishes a sentence.
      let nod = 0;
      if (this.nodT >= 0) {
        const p = (now - this.nodT) / 700;
        nod = p < 1 ? Math.sin(p * Math.PI * 2) * 5 * (1 - p) : 0;
        if (p >= 1) this.nodT = -1;
      }

      const m = this.reduced ? 0 : 1;
      const breathe = Math.sin(t * 1.6) * 1.2 * m;
      const sway = Math.sin(t * 0.7) * 1.2 * m + (s === "speaking" ? c.open * 2 * m : 0);
      const e = this.el;
      e.body.setAttribute("transform", `translate(0 ${breathe.toFixed(2)})`);
      e.head.setAttribute(
        "transform",
        `rotate(${(c.tilt * m + sway).toFixed(2)} 320 300) translate(0 ${(nod * m + c.open * 1.5).toFixed(2)})`
      );
      e.browL.setAttribute("transform", `translate(0 ${(-c.brow).toFixed(2)})`);
      e.browR.setAttribute("transform", `translate(0 ${(-c.brow - (s === "thinking" ? 3 : 0)).toFixed(2)})`);
      e.eyeL.setAttribute("transform", `translate(0 198) scale(1 ${lid}) translate(0 -198)`);
      e.eyeR.setAttribute("transform", `translate(0 198) scale(1 ${lid}) translate(0 -198)`);
      e.irises.forEach((g) => g.setAttribute("transform", `translate(${c.look[0].toFixed(2)} ${c.look[1].toFixed(2)})`));
      this.drawMouth(c.open, c.width, c.smile);

      requestAnimationFrame(this.tick);
    }

    drawMouth(open, width, smile) {
      const cx = 320, cy = 258;
      const hw = 21 * width - open * 3;          // half width; narrows a bit as the jaw drops
      const corner = cy - smile * 4;             // corners lift with a smile
      const top = cy - 2 - open * 3;             // upper lip
      const bottom = cy + 5 + smile * 3 + open * 24; // lower lip
      const d =
        `M${cx - hw} ${corner} Q${cx - hw * 0.5} ${top} ${cx} ${top + 1} ` +
        `Q${cx + hw * 0.5} ${top} ${cx + hw} ${corner} ` +
        `Q${cx} ${bottom + open * 4} ${cx - hw} ${corner} Z`;
      const e = this.el;
      e.mouthIn.setAttribute("d", d);
      e.clip.setAttribute("d", d);
      e.lips.setAttribute("d", d);
      e.lipsFill.setAttribute("d", d);
      // Closed: soft lips. Opening: the dark inside, teeth and tongue fade in.
      const inside = Math.min(1, open * 7).toFixed(2);
      e.mouthIn.setAttribute("opacity", inside);
      e.inside.setAttribute("opacity", inside);
      e.teeth.setAttribute("y", (top - 1).toFixed(1));
      e.tongue.setAttribute("cy", (bottom + 2).toFixed(1));
    }
  }

  window.LingoCartoon = Avatar;
  window.LingoAvatar = window.LingoAvatar || Avatar;
})();
