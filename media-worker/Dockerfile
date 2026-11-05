# Build context is the repository root, where the workspace lockfile lives.
FROM node:26.13.0-alpine3.23 AS build
WORKDIR /repo
COPY package.json package-lock.json tsconfig.base.json ./
COPY media-worker/package.json media-worker/
RUN npm ci --workspace media-worker --include-workspace-root
COPY media-worker media-worker
RUN npm run build --workspace media-worker

FROM node:26.13.0-alpine3.23 AS deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY media-worker/package.json media-worker/
RUN npm ci --workspace media-worker --omit=dev

FROM node:26.13.0-alpine3.23 AS runtime
RUN apk add --no-cache ffmpeg
ENV NODE_ENV=production
WORKDIR /app
COPY --from=deps /repo/node_modules ./node_modules
COPY --from=build /repo/media-worker/dist ./dist
COPY media-worker/prompts ./prompts
COPY media-worker/config ./config
COPY media-worker/package.json ./package.json
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
