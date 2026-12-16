# 1.4.190: Node 22 LTS for the build (only this stage uses Node; it is not part of the final image)
FROM node:22-alpine AS build

WORKDIR /app

ARG REACT_APP_API_URL=/api
ENV REACT_APP_API_URL=${REACT_APP_API_URL}

# 1.5.45: the build uses Vite (vite.config.mjs) instead of Create React App (react-scripts).
# Vite writes no source maps and no inline script into index.html, so the
# Content-Security-Policy can still forbid inline scripts. Output stays in /app/build.

COPY package*.json ./
# Configure resilient retries so a transient registry reset (ECONNRESET /
# network aborted) retries instead of failing the build.
RUN npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set fetch-timeout 600000 \
 && npm install --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build

# 1.4.190: current stable nginx plus the latest Alpine security fixes
FROM nginx:1.30-alpine

RUN apk upgrade --no-cache

COPY nginx.conf /etc/nginx/conf.d/default.conf
# 1.4.197: applies PORTAL_CSP (enforce | report | off) when the container starts.
COPY portal-csp.sh /docker-entrypoint.d/40-portal-csp.sh
RUN chmod 0755 /docker-entrypoint.d/40-portal-csp.sh
COPY --from=build /app/build /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=6 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]
