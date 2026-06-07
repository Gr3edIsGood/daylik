FROM node:22-alpine

# Build tools for better-sqlite3 native addon
RUN apk add --no-cache python3 make g++

WORKDIR /app

# Copy package manifests
COPY package.json package-lock.json ./

# Use npm — no supply-chain age policy, runs install scripts (builds better-sqlite3 for Linux)
RUN npm install --prefer-offline 2>&1 || npm install

# Copy source and build
COPY . .
RUN npx nuxt build

# Persistent data directory (mounted as volume)
RUN mkdir -p /app/.data

EXPOSE 3000
ENV NODE_ENV=production
ENV NITRO_PORT=3000

CMD ["node", ".output/server/index.mjs"]
