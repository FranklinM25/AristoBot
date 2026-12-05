# --- Stage 1: Build ---
FROM node:24-slim AS builder

WORKDIR /app

# Copy dependency manifests and install all dependencies (including TypeScript)
COPY package*.json ./
RUN npm ci

# Copy source code and compile TypeScript to /app/dist
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# --- Stage 2: Production Runtime ---
FROM node:24-slim AS runner

# Install ffmpeg for voice transcoding and audio duration extraction
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV NODE_ENV=production
ENV MEDIA_DIR=/app/media
ENV FFMPEG_PATH=/usr/bin/ffmpeg

# Install production dependencies only
COPY package*.json ./
RUN npm ci --omit=dev

# Copy compiled JavaScript from builder stage
COPY --from=builder /app/dist ./dist

# Create volume mount directory and grant ownership to the non-root 'node' user
RUN mkdir -p /app/media && chown -R node:node /app

USER node

CMD ["node", "dist/index.js"]
