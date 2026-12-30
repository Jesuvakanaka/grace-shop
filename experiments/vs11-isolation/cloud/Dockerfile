# syntax=docker/dockerfile:1
# Vyra's test copy for Google Cloud: the app, its own small database and made-up products in one image. Not for real shops.
#   docker build -f experiments/vs11-isolation/cloud/Dockerfile .
FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates ffmpeg fonts-dejavu-core postgresql \
  && rm -rf /var/lib/apt/lists/* \
  && ln -s /usr/lib/postgresql/*/bin/* /usr/local/bin/ \
  && groupadd --system --gid 1001 grace && useradd --system --uid 1001 --gid grace --home-dir /tmp grace \
  && mkdir /demo && chown grace:grace /demo /app
USER grace
ENV NEXT_TELEMETRY_DISABLED=1 GRACE_MULTI_BUSINESS=true HOME=/tmp NPM_CONFIG_CACHE=/tmp/.npm NPM_CONFIG_UPDATE_NOTIFIER=false
COPY --chown=grace:grace package.json package-lock.json ./
RUN npm ci --ignore-scripts && rm -rf /tmp/.npm
COPY --chown=grace:grace . .
RUN npx prisma generate && npm run build && rm -rf node_modules/@next/swc-* .next/standalone .next/cache/turbopack .next/cache/webpack
ARG OWNER_HASH_FILE=experiments/vs11-isolation/cloud/owner.hash
RUN initdb -D /demo/pg -U grace --auth=trust -E UTF8 --locale=C.UTF-8 > /dev/null \
  && { pg_ctl -D /demo/pg -w -o "-c listen_addresses=localhost -c unix_socket_directories=/tmp" -l /tmp/pg.log start || { cat /tmp/pg.log; exit 1; }; } \
  && VYRA_DEMO_PASSWORD_HASH="$(cat "$OWNER_HASH_FILE")" node --import tsx experiments/vs11-isolation/cloud/seed.ts \
  && pg_ctl -D /demo/pg -w -m fast stop && rm -f /tmp/pg.log
ENV NODE_ENV=production MALLOC_ARENA_MAX=2 PORT=8080
EXPOSE 8080
CMD ["sh", "experiments/vs11-isolation/cloud/start.sh"]
