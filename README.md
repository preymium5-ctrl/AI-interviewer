# Lingo – open-source AI interviewer

A video call where an animated AI interviewer asks you questions out loud, listens to
your spoken answers, sees you through your camera, asks follow-ups, and gives you a
feedback report at the end (including tips on eye contact, posture and framing).
Everything runs on your own PC. No cloud APIs, no keys.

| Part      | Open-source tool                     | Where it runs   |
|-----------|--------------------------------------|-----------------|
| Hearing   | faster-whisper (`small` model)       | CPU             |
| Thinking  | Ollama + Gemma 3 4B                  | GPU (GTX 1660)  |
| Seeing    | Gemma 3 4B (same model, vision)      | GPU, background |
| Speaking  | Piper (`en_US-lessac-medium` voice)  | CPU             |
| Call page | Plain HTML/JS (camera + mic)         | Your browser    |
| Avatar    | AI-generated photo (Stable Diffusion XL), animated with WebGL and lip-synced to the voice | Your browser    |

## Run it

```powershell
.\start.ps1
```

Then open http://localhost:8000 in Chrome or Edge, allow camera + microphone, fill in
the role, and press **Join call**. Answer out loud; when you pause for about 2 seconds
Lingo takes your answer (or press **Done answering**). Press **End** for your feedback.

Use headphones if you can, so the AI's voice isn't picked up by your mic.

## Settings (environment variables)

| Variable         | Default                                | Meaning                               |
|------------------|----------------------------------------|---------------------------------------|
| `LINGO_MODEL`    | `gemma3:4b`                            | Any Ollama model (`ollama pull ...`)  |
| `LINGO_VISION`   | `1`                                    | `0` turns camera vision off           |
| `LINGO_LLM_URL`  | `http://localhost:11434/v1`            | Any OpenAI-compatible server          |
| `LINGO_WHISPER`  | `small`                                | `base` = faster, `medium` = better    |
| `LINGO_VOICE`    | `voices/en_US-lessac-medium.onnx`      | Any Piper voice                       |

## How seeing works

Looking at a picture takes this GPU about 10 seconds, so it never happens before a reply.
About 1.5 s into each answer the page sends one camera snapshot; the model describes it
in the background while you keep talking, and the interviewer gets that description as
text. Snapshots are kept only in memory; just the short text descriptions are saved with
the interview in `sessions/`.

## Files

- `server.py` – API: start interview, hear answer, speak, write feedback
- `static/app.js` – the call: mic, voice-activity detection, snapshots, lip sync
- `static/avatar-photo.js` – Lingo's realistic face: reshapes `static/avatar/face.jpg` live (jaw and mouth with the voice, blinks, glances, nods)
- `static/avatar/listening.mp4`, `thinking.mp4`, `talking.mp4` – 8-second loops made in Google Flow (Omni 1.2 Flash) with `face.jpg` as both the first and the last frame, so they hand over to the live photo seamlessly. Played while Lingo listens, thinks or talks (the talking clip plays muted under her real voice, repeating its speaking part, 0.4–6.3 s, for longer replies). Delete them to use only the live photo, which lip-syncs to the voice by itself.
- `static/avatar.js` – the drawn face, used if WebGL or the photo is missing
- `tools/make_face.py` – makes new candidate faces with Stable Diffusion XL (needs `tools/.venv-gen`; about 16 minutes per face on a GTX 1660)
- `tools/face_points.py` – finds the eyes, brows, lips and chin in a face photo (MediaPipe) and writes `face.json`

## Changing the interviewer's face

1. `tools\.venv-gen\Scripts\python tools\make_face.py 4 2000` makes four new people in `tools\faces\` (edit `PROMPT` in that file to describe someone else). The people in these pictures do not exist.
2. Copy the one you like to `static\avatar\face.jpg`. Pick one facing the camera, eyes open, lips closed, no glasses.
3. `tools\.venv-gen\Scripts\python tools\face_points.py static\avatar\face.jpg static\avatar\face.json preview.jpg` and check that the dots in `preview.jpg` sit on the eyes, brows, lips and chin.
4. Make new `listening.mp4`, `thinking.mp4` and `talking.mp4` for the new face (in Google Flow: open the photo, Animate, set the same photo as the End frame), or delete the old ones.
5. Reload the page.

## Getting the voice

The Piper voice isn't stored in this repository. Download both files into `voices/`:

- https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx
- https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json

Check the voice's model card for its license before using it in a public product.

## Publishing (Vercel + Railway)

The website and the server are published separately:

- **Railway** runs `server.py` from the `Dockerfile` (speech to text, voice, interview logic, saved
  interviews). Attach a volume at `/data` so interviews survive redeploys. Settings:

  | Variable | Example | What it does |
  |---|---|---|
  | `LINGO_LLM_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | Hosted, OpenAI-compatible model API |
  | `LINGO_MODEL` | `gemma-3-27b-it` | The model to use |
  | `LINGO_LLM_KEY` | *(your API key)* | Add it yourself in Railway's Variables tab |
  | `LINGO_LLM_SYSTEM` | `0` | Gemma on the Gemini API has no system role |
  | `LINGO_LLM_JSON` | `0` | ...and no JSON-schema mode |
  | `LINGO_LLM_REASONING` | `low` | Only for reasoning models such as GPT-5 (leave unset for Gemma) |
  | `LINGO_LLM_EXTRA` | `{"thinking":{"type":"disabled"}}` | Extra JSON sent with every AI request (this one turns off GLM thinking) |
  | `LINGO_LLM_TIMEOUT` | `120` | Seconds to wait for each AI reply before retrying |
  | `LINGO_COMPANY` | `Acme Robotics` | Company the candidate is interviewing with. When set, Lingo ends by asking "Do you have any questions about Acme Robotics?" |
  | `LINGO_COMPANY_INFO` | `We build warehouse robots...` | What Lingo may say about the company (what you do, team, culture, work setup, perks). It never makes up anything beyond this |
  | `LINGO_ORIGINS` | `https://your-site.vercel.app` | The website allowed to call the server |
  | `LINGO_MAX_STARTS_PER_HOUR` | `10` | Interviews per visitor per hour |

- **Vercel** builds the static site with `vercel-build.sh` (see `vercel.json`). Set
  `LINGO_API_URL` to the Railway server's address, e.g. `https://lingo-server.up.railway.app`.
