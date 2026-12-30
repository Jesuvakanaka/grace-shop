# syntax=docker/dockerfile:1
# ZP-975: the image for real Vyra shops: the server, and the set-up and update programs (server/*.ts). No secrets inside.
#   docker build -f deploy/vyra/Dockerfile .
FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NEXT_TELEMETRY_DISABLED=1 GRACE_MULTI_BUSINESS=true
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY . .
RUN npx prisma generate && npm run build && rm -rf node_modules/@next/swc-* .next/standalone .next/cache

# psql and pg_dump are for server/backup.ts; Debian's own are version 15 and the database is 16.
FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg fonts-dejavu-core postgresql-common \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends postgresql-client-16 \
  && rm -rf /var/lib/apt/lists/* \
  && groupadd --system --gid 1001 vyra && useradd --system --uid 1001 --gid vyra --home-dir /app vyra
# The two memory limits keep it well inside 1 GB with 20 shops: docs/architecture/vyra-start-hosting-and-data.md.
ENV NODE_ENV=production MALLOC_ARENA_MAX=2 NEXT_TELEMETRY_DISABLED=1 GRACE_MULTI_BUSINESS=true PORT=8080 HOME=/tmp NPM_CONFIG_CACHE=/tmp/.npm NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --from=build /app/package.json /app/next.config.ts /app/tsconfig.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/src ./src
COPY --from=build /app/server ./server
RUN mkdir -p .next/cache && chown -R vyra:vyra .next/cache
USER vyra
EXPOSE 8080
CMD ["node", "--max-old-space-size=512", "--import", "tsx", "server/vyra.ts"]
