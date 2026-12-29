FROM node:22-alpine

# Build tools for better-sqlite3 native addon
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Corepack: activate the exact pnpm from packageManager
ENV COREPACK_ENABLE_STRICT=0
RUN corepack prepare pnpm@11.24.0 --activate

# Copy package manifests + workspace settings
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./

# Install with exact frozen lockfile (runs build scripts for native addons;
# allowed via allowBuilds in pnpm-workspace.yaml)
RUN corepack pnpm install --frozen-lockfile

# Speech recognizer binaries (~36 MB, pinned by SHA-256): their own layer, so a
# deploy downloads them only when the TinyASR version changes. `pnpm build`
# below re-verifies them and skips the download.
COPY scripts/fetch-asr.mjs scripts/tar.mjs scripts/
COPY app/lib/recognizer/manifest.json app/lib/recognizer/
RUN node scripts/fetch-asr.mjs

# Copy source and build
COPY . .
RUN corepack pnpm build

# Persistent data directory (mounted as volume)
RUN mkdir -p /app/.data

EXPOSE 3000
ENV NODE_ENV=production
ENV NITRO_PORT=3000

# Runtime deps: the app reads .data/daylik.db at runtime from the volume
CMD ["node", ".output/server/index.mjs"]