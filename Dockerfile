# One image for both processes:
#   server: node packages/server/dist/main.js   (API + dashboard + media)
#   worker: node packages/worker/dist/main.js   (downloads, transcription, rendering)

# ---- build ------------------------------------------------------------------
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/core/package.json packages/core/
COPY packages/providers/package.json packages/providers/
COPY packages/server/package.json packages/server/
COPY packages/worker/package.json packages/worker/
COPY packages/dashboard/package.json packages/dashboard/
COPY scripts/package.json scripts/
RUN npm ci --no-audit --no-fund
COPY tsconfig.base.json ./
COPY packages packages
COPY scripts scripts
RUN npm run build && npm prune --omit=dev --no-audit --no-fund

# ---- runtime ----------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime
# ffmpeg: johnvansickle static build, not Debian's package. Debian's ffmpeg (5.1 and 7.1)
# fails with "Cannot allocate memory" on the long per-frame perspective expressions the
# face-tracking renderer generates; this build renders them. The version check makes the
# image fail to build (instead of reels failing to render) if the upstream release changes.
ARG TARGETARCH
ARG FFMPEG_VERSION=7.0.2
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl xz-utils fontconfig fonts-noto-core \
 && rm -rf /var/lib/apt/lists/* \
 && curl -fsSL "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${TARGETARCH:-amd64}-static.tar.xz" \
    | tar -xJ --strip-components=1 -C /usr/local/bin --wildcards '*/ffmpeg' '*/ffprobe' \
 && ffmpeg -version | head -1 | grep -q "version ${FFMPEG_VERSION}-static" \
 || { echo "expected static ffmpeg ${FFMPEG_VERSION}; update FFMPEG_VERSION after testing reel renders" >&2; exit 1; }
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /uvx /usr/local/bin/

ENV NODE_ENV=production \
    UV_CACHE_DIR=/opt/uv/cache \
    UV_PYTHON_INSTALL_DIR=/opt/uv/python \
    UV_TOOL_DIR=/opt/uv/tools \
    UV_TOOL_BIN_DIR=/usr/local/bin \
    MEDIA_DIR=/data/media \
    DASHBOARD_DIR=/app/packages/dashboard/dist

WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/packages packages
COPY ml ml
COPY assets assets

# yt-dlp, plus the face-tracking Python env (OpenCV) pre-installed so the first job doesn't wait for it.
RUN uv tool install yt-dlp \
 && uv run --quiet --python 3.12 --script ml/track_subjects.py --help > /dev/null \
 && mkdir -p /data/media /home/node/.cache \
 && chown -R node:node /data /opt/uv /home/node/.cache

USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD curl -fsS http://localhost:4000/api/config || exit 1
CMD ["node", "packages/server/dist/main.js"]
