# ─────────────────────────────────────────────────────────────────────────────
# BunWa — WhatsApp HTTP API Server
# Multi-stage Docker build: Bun builder → slim production runtime.
# ─────────────────────────────────────────────────────────────────────────────

# ──────────── stage 1: build ────────────
FROM oven/bun:1.4.2 AS builder
WORKDIR /app

# Skip Puppeteer's Chromium download at install time — WEBJS users mount
# Chrome from the host or install it in a derived image.
ENV PUPPETEER_SKIP_DOWNLOAD=true

# Install all deps (including dev deps needed for the frontend build)
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

# Install frontend deps (separate tree)
COPY frontend/package.json frontend/bun.lock ./frontend/
RUN cd frontend && bun install --frozen-lockfile

# Copy source and build the frontend
COPY . .
# Fetch the built-in embedding model once at image build time (pinned, checksummed).
RUN bun run src/core/knowledge/bge/fetch.ts
RUN bash scripts/build-frontend.sh

# ──────────── stage 2: production ────────────
FROM oven/bun:1.4.2-slim
WORKDIR /app

# ffmpeg — required for transcoding voice notes to OGG/Opus (WhatsApp voice
# notes only accept Opus). Without it, sendVoice with convert=true fails.
RUN apt-get update && \
    apt-get install -y --no-install-recommends ffmpeg && \
    rm -rf /var/lib/apt/lists/*

# Non-root user
RUN groupadd --system --gid 1001 bunwa && \
    useradd --system --uid 1001 --gid bunwa bunwa

# Runtime files only — no frontend/ source, no scripts/, no __tests__/
# tsconfig.json is required at runtime: Bun reads experimentalDecorators /
# emitDecoratorMetadata from it, without which class-transformer decorators
# throw at import time.
COPY --from=builder /app/src ./src
COPY --from=builder /app/frontend-dist ./frontend-dist
COPY --from=builder /app/.cache/models ./.cache/models
COPY --from=builder /app/package.json /app/bun.lock /app/tsconfig.json ./

# Production deps (skips typescript, oxlint, @types/*, and dev-only packages)
ENV PUPPETEER_SKIP_DOWNLOAD=true
RUN bun install --frozen-lockfile --production
# Keep only this platform's onnxruntime binary (~35 MB instead of ~290 MB).
RUN arch=$(uname -m | sed 's/x86_64/x64/; s/aarch64/arm64/') \
 && cd node_modules/onnxruntime-node/bin/napi-v6 \
 && rm -rf darwin win32 \
 && find linux -mindepth 1 -maxdepth 1 ! -name "$arch" -exec rm -rf {} +

# ── data dirs ────────────────────────────────────────────────────────────────
# .sessions   — WhatsApp auth state, session index, SQLite databases
# .media      — downloaded media files
# data        — audit logs, templates, export/import artifacts
RUN mkdir -p /app/.sessions /app/.media /app/data && \
    chown -R bunwa:bunwa /app/.sessions /app/.media /app/data

# ── volumes ──────────────────────────────────────────────────────────────────
# Mount these from the host or a named volume so auth state and media survive
# container restarts:
#   /app/.sessions   — session auth state + SQLite DBs
#   /app/.media      — downloaded WhatsApp media
#   /app/data        — audit logs, templates
#   /app/.env        — configuration (or use env vars)
VOLUME ["/app/.sessions", "/app/.media", "/app/data"]

USER bunwa

# ── defaults (override with -e or .env) ──────────────────────────────────────
ENV PORT=3000
ENV WHATSAPP_DEFAULT_ENGINE=NOWEB
ENV WHATSAPP_FILES_FOLDER=/app/.media
ENV BUNWA_LOCAL_STORE_BASE_DIR=/app/.sessions
ENV BUNWA_STORAGE_DIR=/app/data
ENV DATA_DIR=/app/data

EXPOSE 3000

# Health check — hits the unauthenticated /health endpoint every 30s.
# Uses bun's fetch since the slim image ships neither curl nor wget.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD bun -e "const r=await fetch('http://localhost:'+(process.env.PORT||3000)+'/health');process.exit(r.ok?0:1)"

# --no-orphans: when the server exits (graceful shutdown, crash, container
# stop), kill every descendant process it spawned — e.g. the Chrome running
# inside a WEBJS session — instead of leaving them behind.
CMD ["bun", "run", "--no-orphans", "src/main.ts"]
