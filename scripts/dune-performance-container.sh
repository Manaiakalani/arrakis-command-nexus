#!/usr/bin/env bash
# Run the map performance sampler as a host-networked container when the
# operator does not have root for a systemd unit. Requires Docker and a host
# project directory at ~/dune-server-docker (override with DUNE_PROJECT_DIR).
set -euo pipefail

PROJECT_DIR="${DUNE_PROJECT_DIR:-$HOME/dune-server-docker}"
IMAGE="${DUNE_PERF_IMAGE:-dune-map-performance:local}"
NAME="${DUNE_PERF_CONTAINER:-dune-map-performance}"
BUILD_DIR="$(mktemp -d)"
trap 'rm -rf "$BUILD_DIR"' EXIT

cat > "$BUILD_DIR/Dockerfile" <<'EOF'
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends tcpdump iproute2 coreutils \
    && rm -rf /var/lib/apt/lists/*
COPY dune-map-performance.py /usr/local/lib/dune-map-performance.py
WORKDIR /workspace
CMD ["python3", "-I", "-B", "/usr/local/lib/dune-map-performance.py"]
EOF

cp "$PROJECT_DIR/scripts/map_performance.py" "$BUILD_DIR/dune-map-performance.py"
docker build -t "$IMAGE" "$BUILD_DIR"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d \
  --name "$NAME" \
  --restart unless-stopped \
  --network host \
  --pid host \
  --cap-add NET_RAW \
  --cap-add SYS_PTRACE \
  --cap-add DAC_READ_SEARCH \
  -v "$PROJECT_DIR:/workspace:ro" \
  -v "$PROJECT_DIR/dashboard-data:/workspace/dashboard-data:rw" \
  -v /sys:/sys:ro \
  "$IMAGE"
echo "Started $NAME (image $IMAGE)"
