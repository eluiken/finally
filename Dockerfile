# syntax=docker/dockerfile:1.7
# ============================================================================
# FinAlly — AI Trading Workstation
# Multi-stage Docker build:
#   Stage 1 (frontend-builder): Build the Next.js static export
#   Stage 2 (runtime):          Python 3.12 + uv + FastAPI serving API + static
# ============================================================================

# ---------------------------------------------------------------------------
# Stage 1 — Build the Next.js frontend as a static export
# ---------------------------------------------------------------------------
FROM node:20-slim AS frontend-builder

WORKDIR /build

# Install deps first (better layer caching).
# We copy lockfiles eagerly; the actual frontend may use npm, pnpm, or yarn.
COPY frontend/package*.json ./
RUN if [ -f package-lock.json ]; then \
        npm ci; \
    else \
        npm install; \
    fi

# Copy the rest of the frontend source and build a static export.
# The frontend's next.config.{js,ts,mjs} must set `output: 'export'`,
# which causes `next build` to emit a static site into ./out
COPY frontend/ ./
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

# Some Next.js setups already write into `out/`. If a project happens to
# emit into `dist/` or `build/`, normalise by symlinking — never fail.
RUN if [ -d out ]; then \
        echo "Static export found in out/"; \
    elif [ -d dist ]; then \
        ln -s dist out; \
    elif [ -d build ]; then \
        ln -s build out; \
    else \
        echo "ERROR: no static export produced (expected ./out)"; \
        exit 1; \
    fi


# ---------------------------------------------------------------------------
# Stage 2 — Python runtime
# ---------------------------------------------------------------------------
FROM python:3.12-slim AS runtime

# System deps. `curl` for healthchecks; `ca-certificates` for HTTPS to OpenRouter.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       curl \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Install uv (fast Python package manager).
COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /usr/local/bin/

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_LINK_MODE=copy \
    UV_COMPILE_BYTECODE=1 \
    UV_PROJECT_ENVIRONMENT=/app/.venv \
    PATH=/app/.venv/bin:$PATH

WORKDIR /app

# Install Python dependencies first (cached unless lockfile changes).
COPY backend/pyproject.toml backend/uv.lock ./
RUN uv sync --frozen --no-install-project --no-dev

# Copy backend source and finalise project install.
COPY backend/app ./app
COPY backend/README.md ./README.md
RUN uv sync --frozen --no-dev

# Copy the built frontend static export into the location FastAPI mounts.
# backend/app/main.py mounts `Path("static")` (relative to CWD = /app).
COPY --from=frontend-builder /build/out ./static

# The DB lives on a mounted volume.
RUN mkdir -p /app/db
VOLUME ["/app/db"]

ENV DB_PATH=/app/db/finally.db \
    HOST=0.0.0.0 \
    PORT=8000

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:8000/api/health || exit 1

CMD ["uv", "run", "--no-dev", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
