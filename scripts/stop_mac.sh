#!/usr/bin/env bash
# FinAlly — stop the application container (macOS / Linux).
#
# Stops and removes the `finally` container. The `finally-data` volume
# (and therefore the SQLite database) is preserved.
#
# Usage:
#   ./scripts/stop_mac.sh

set -euo pipefail

CONTAINER_NAME="finally"

if ! command -v docker >/dev/null 2>&1; then
    echo "ERROR: docker not found in PATH." >&2
    exit 1
fi

if docker ps -a --format '{{.Names}}' | grep -qx "$CONTAINER_NAME"; then
    echo ">> Stopping container $CONTAINER_NAME ..."
    docker stop "$CONTAINER_NAME" >/dev/null 2>&1 || true
    echo ">> Removing container $CONTAINER_NAME ..."
    docker rm "$CONTAINER_NAME" >/dev/null 2>&1 || true
    echo "Stopped. Data volume preserved (volume: finally-data)."
else
    echo "No container named '$CONTAINER_NAME' is running."
fi
