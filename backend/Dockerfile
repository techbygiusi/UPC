# 1.4.190: Node 24 LTS, dependencies built in their own stage, runtime without npm/corepack/yarn
# (not needed at runtime and the most frequent source of image scanner findings).
FROM node:24-alpine AS deps

WORKDIR /app

# 1.5.45: the database uses node:sqlite (built into Node), no native addon is needed.
# PORTAL_DB_DRIVER=sqlite3 installs the old sqlite3 package again (way back, see docker-compose.yml).
ARG PORTAL_DB_DRIVER=node

# Build tools only for optional native modules (cpu-features of ssh2, sqlite3 for the way back); they stay in this stage.
RUN apk add --no-cache python3 make g++

COPY package*.json ./

# Configure resilient retries first so a transient registry reset (ECONNRESET / network aborted)
# retries instead of failing the build.
RUN npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set fetch-timeout 600000 \
 && npm install --omit=dev --no-audit --no-fund \
 && if [ "$PORTAL_DB_DRIVER" = "sqlite3" ]; then npm install --omit=dev --no-audit --no-fund --no-save sqlite3@6.0.1; fi

FROM node:24-alpine

WORKDIR /app

# Current Alpine security fixes first.
# ICMP availability checks for self-service IP pool allocation.
# ffmpeg (1.4.28): converts console recordings from WebM to MP4 (H.264).
RUN apk upgrade --no-cache \
 && apk add --no-cache iputils unzip ffmpeg \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg /opt/yarn-* /root/.npm

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Create data directory
RUN mkdir -p ./data

# Expose port
EXPOSE 3001

# Health check
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=6 \
  CMD node -e "const http = require('http'); const port = process.env.BACKEND_PORT || 3001; const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 3000 }, (res) => { process.exit(res.statusCode === 200 ? 0 : 1); }); req.on('timeout', () => { req.destroy(); process.exit(1); }); req.on('error', () => process.exit(1));"

# Start application
CMD ["node", "app.js"]
