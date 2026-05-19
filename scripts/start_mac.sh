#!/usr/bin/env bash
# FinAlly — start the application container (macOS / Linux).
#
# Usage:
#   ./scripts/start_mac.sh            # start (build image if missing)
#   ./scripts/start_mac.sh --build    # force-rebuild the image
#   ./scripts/start_mac.sh --no-open  # don't try to open the browser
#
# Idempotent: safe to run repeatedly. The persistent SQLite volume
# (`finally-data`) is preserved across restarts.

set -euo pipefail

IMAGE_NAME="finally:latest"
CONTAINER_NAME="finally"
VOLUME_NAME="finally-data"
HOST_PORT="${HOST_PORT:-8000}"

# Resolve project root regardless of cwd.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

FORCE_BUILD=0
OPEN_BROWSER=1
for arg in "$@"; do
    case "$arg" in
        --build)    FORCE_BUILD=1 ;;
        --no-open)  OPEN_BROWSER=0 ;;
        -h|--help)
            sed -n '2,12p' "${BASH_SOURCE[0]}"
            exit 0
            ;;
        *)
            echo "Unknown argument: $arg" >&2
            exit 2
            ;;
    esac
done

if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: docker not found in PATH. Install Docker Desktop and try again." >&2
    exit 1
fi

if ! docker info >/dev/null 2>&1; then
    echo "ERROR: Docker daemon is not running. Start Docker Desktop and retry." >&2
    exit 1
fi

ENV_FILE="$PROJECT_ROOT/.env"
if [[ ! -f "$ENV_FILE" ]]; then
    if [[ -f "$PROJECT_ROOT/.env.example" ]]; then
        echo "No .env found — copying .env.example to .env (edit it to add your API keys)."
        cp "$PROJECT_ROOT/.env.example" "$ENV_FILE"
    else
        echo "ERROR: no .env or .env.example found in $PROJECT_ROOT" >&2
        exit 1
    fi
fi

# Build the image if missing or --build was passed.
if [[ "$FORCE_BUILD" == "1" ]] || ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
    echo ">> Building image $IMAGE_NAME ..."
    docker build -t "$IMAGE_NAME" "$PROJECT_ROOT"
fi

# Ensure the named volume exists (docker run --volume would create it, but
# being explicit makes the script self-documenting).
if ! docker volume inspect "$VOLUME_NAME" >/dev/null 2>&1; then
    docker volume create "$VOLUME_NAME" >/dev/null
fi

# If a container by this name already exists, remove it so we can re-run
# with fresh settings. The data lives in the volume, so this is safe.
if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    echo ">> Removing existing container $CONTAINER_NAME ..."
    docker rm -f "$CONTAINER_NAME" >/dev/null
fi

echo ">> Starting container $CONTAINER_NAME on port $HOST_PORT ..."
docker run -d \
    --name "$CONTAINER_NAME" \
    --env-file "$ENV_FILE" \
    -p "$HOST_PORT:8000" \
    -v "$VOLUME_NAME:/app/db" \
    --restart unless-stopped \
    "$IMAGE_NAME" >/dev/null

URL="http://localhost:$HOST_PORT"
echo ""
echo "FinAlly is starting up."
echo "  URL:        $URL"
echo "  Logs:       docker logs -f $CONTAINER_NAME"
echo "  Stop:       ./scripts/stop_mac.sh"
echo ""

# Wait briefly for the health endpoint to come up before opening the browser.
if [[ "$OPEN_BROWSER" == "1" ]]; then
    for _ in 1 2 3 4 5 6 7 8 9 10; do
        if curl -fsS "$URL/api/health" >/dev/null 2>&1; then
            break
        fi
        sleep 1
    done
    if command -v open >/dev/null 2>&1; then
        open "$URL" || true
    elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "$URL" >/dev/null 2>&1 || true
    fi
fi
