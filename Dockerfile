# Lingo's server for Railway (CPU only): speech to text, voice, interview logic.
# The language model runs elsewhere (set LINGO_LLM_URL, LINGO_MODEL, LINGO_LLM_KEY).
FROM python:3.12-slim

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/app/models \
    LINGO_HOST=0.0.0.0 \
    LINGO_SESSIONS=/data/sessions \
    LINGO_WHISPER=small

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install -r requirements.txt

# Bake the voice and the Whisper model into the image so the server starts quickly.
RUN mkdir -p voices \
    && curl -fsSL -o voices/en_US-lessac-medium.onnx \
       https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx \
    && curl -fsSL -o voices/en_US-lessac-medium.onnx.json \
       https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json
RUN python -c "from faster_whisper import WhisperModel; WhisperModel('small', device='cpu', compute_type='int8')"

COPY server.py .
COPY static ./static

CMD ["python", "server.py"]
