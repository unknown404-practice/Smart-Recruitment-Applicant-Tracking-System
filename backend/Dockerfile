# syntax=docker/dockerfile:1

FROM node:20.18.1-alpine3.20 AS builder
WORKDIR /app/backend

COPY backend/package.json backend/package-lock.json ./
RUN npm ci

COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:20.18.1-alpine3.20 AS runner
WORKDIR /app/backend

ENV NODE_ENV=production
ENV PORT=5000
ENV UPLOAD_DIR=/app/uploads

RUN mkdir -p /app/uploads /app/database/migrations && chown -R node:node /app

COPY --chown=node:node --from=builder /app/backend/package.json ./package.json
COPY --chown=node:node --from=builder /app/backend/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/backend/dist ./dist
COPY --chown=node:node backend/docker-entrypoint.js ./docker-entrypoint.js
COPY --chown=node:node database/migrations /app/database/migrations

USER node

EXPOSE 5000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:5000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "docker-entrypoint.js"]
