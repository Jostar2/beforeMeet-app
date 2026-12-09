# syntax=docker/dockerfile:1
# beforeMeet 단일 볼륨 컨테이너 (Node 24 + 내장 node:sqlite 영구 볼륨 /app/.data)

FROM node:24-bookworm-slim AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY mcp-server/package.json mcp-server/package-lock.json ./mcp-server/
RUN npm ci && npm --prefix mcp-server ci

COPY . .
ENV NEXT_TELEMETRY_DISABLED=1 \
    NODE_OPTIONS="--max-old-space-size=2560"
RUN npm run build && npm --prefix mcp-server run build && npm prune --omit=dev

FROM node:24-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    BM_DATA_DIR=/app/.data \
    BM_LAN=1 \
    BM_ADMIN=0 \
    PORT=3010

# 호스트의 공식 claude CLI 바이너리·인증 정보를 마운트해 쓸 수 있도록 기본 경로를 PATH에 포함한다.
ENV PATH="/home/node/.local/bin:${PATH}"

COPY --from=builder --chown=node:node /app/package.json /app/package-lock.json /app/next.config.ts ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/.next ./.next
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/e2e/fixtures/ai ./e2e/fixtures/ai
COPY --from=builder --chown=node:node /app/scripts/backup-sqlite.mjs ./scripts/backup-sqlite.mjs
COPY --from=builder --chown=node:node /app/mcp-server/package.json ./mcp-server/package.json
COPY --from=builder --chown=node:node /app/mcp-server/node_modules ./mcp-server/node_modules
COPY --from=builder --chown=node:node /app/mcp-server/dist ./mcp-server/dist

RUN mkdir -p /app/.data /backups && chown -R node:node /app/.data /backups && chmod 700 /app/.data /backups

USER node
VOLUME ["/app/.data"]
EXPOSE 3010

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3010/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "--port", "3010"]
