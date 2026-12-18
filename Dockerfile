# syntax=docker/dockerfile:1

# One Node.js process serves the web interface and the API. The data (datasets, endpoints, runs) is stored in SQLite
# under /data; endpoint credentials are encrypted with SECRET_KEY.

# The build stages run on the build machine: the web interface, the compiled server and the server's runtime
# dependencies are plain JavaScript (no native modules; SQLite is built into Node.js), so multi-arch images need no
# emulation.

# 1. Build the web interface and the server.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY public ./public
COPY src ./src
COPY server ./server
RUN npm run build

# 2. Runtime dependencies of the server only (the web interface is bundled into dist).
FROM --platform=$BUILDPLATFORM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
RUN npm ci --omit=dev --workspace=server --no-audit --no-fund \
 && mkdir -p /out/data

# 3. Runtime image. It has no RUN steps, so it builds for any platform without emulation.
FROM node:24-alpine
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8080 \
    DATABASE_PATH=/data/rag-quality-studio.db \
    CLIENT_DIR=/app/dist
WORKDIR /app/server
COPY --from=deps /app/package.json /app/
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=build /app/server/package.json ./
COPY --from=build /app/server/dist ./dist
COPY --from=build /app/dist /app/dist
COPY --from=deps --chown=node:node /out/data /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/index.js"]
