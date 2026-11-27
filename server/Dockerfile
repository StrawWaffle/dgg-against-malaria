# The raffle API. Build from the repo root, so the saved AMF list can be copied in:
#   docker build -f server/Dockerfile .
FROM node:22-bookworm AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
# better-sqlite3 compiles itself here; the full image has the build tools.
RUN npm ci
COPY server/ ./
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
WORKDIR /app/server
ENV NODE_ENV=production DB_FILE=/data/raffle.db SEED_DIR=/app/seed PORT=8787
COPY --from=build /app/server/node_modules ./node_modules
COPY --from=build /app/server/dist ./dist
COPY server/drizzle ./drizzle
COPY server/package.json ./
# Read once, on first start, into an empty database.
COPY src/data/amf.json src/data/raffle-2023.json /app/seed/
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/src/index.js"]
