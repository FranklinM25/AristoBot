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

# Copy standalone static ffmpeg binary (~80MB) instead of full Debian apt packages (~700MB)
COPY --from=mwader/static-ffmpeg:7.1 /ffmpeg /usr/bin/ffmpeg

WORKDIR /app
ENV NODE_ENV=production
ENV MEDIA_DIR=/app/media
ENV FFMPEG_PATH=/usr/bin/ffmpeg

# Install production dependencies only and clean npm cache
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy compiled JavaScript from builder stage
COPY --from=builder /app/dist ./dist

# Create volume mount directory and grant ownership to the non-root 'node' user
RUN mkdir -p /app/media/tracks && chown -R node:node /app

USER node

CMD ["node", "dist/index.js"]
