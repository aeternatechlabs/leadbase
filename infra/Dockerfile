# One image for leadbase-api (node dist/server.js) and leadbase-worker (node dist/worker.js),
# MASTER-PLAN §2. It also carries the Prisma CLI in /app/db for `migrate deploy` and the seed.
# Build from the repo root: docker build -f infra/Dockerfile .

FROM node:24-bookworm-slim AS build
ENV CI=true TURBO_TELEMETRY_DISABLED=1
# Prisma picks its engine by the OpenSSL it finds, so build and runtime must both have OpenSSL 3.
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN npm install -g pnpm@12.23.0
WORKDIR /src
COPY . .
RUN pnpm install --frozen-lockfile --filter "@leadbase/backend..."
RUN pnpm --filter "@leadbase/backend..." run build
# Self-contained copies (no symlinks back to /src): the API with production dependencies only,
# and the database package with its CLI dependencies for migrations and the seed.
RUN pnpm --config.inject-workspace-packages=true --filter @leadbase/backend deploy --prod /out/app \
 && pnpm --config.inject-workspace-packages=true --filter @leadbase/db deploy /out/db \
 && test -f /out/app/node_modules/@leadbase/db/dist/generated/prisma/client.js \
 && test -f /out/db/src/generated/prisma/client.ts \
 && test -x /out/db/node_modules/.bin/prisma

FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
# /app/db/node_modules/.bin holds prisma and tsx, which `prisma db seed` runs.
ENV NODE_ENV=production PATH=/app/db/node_modules/.bin:$PATH
WORKDIR /app
COPY --from=build --chown=root:root /out/app/package.json ./package.json
COPY --from=build --chown=root:root /out/app/dist ./dist
COPY --from=build --chown=root:root /out/app/node_modules ./node_modules
COPY --from=build --chown=root:root /out/db /app/db
ARG GIT_SHA=unknown
LABEL org.opencontainers.image.source="https://github.com/aeternatechlabs/leadbase" \
      org.opencontainers.image.revision="$GIT_SHA" \
      com.aeternatechlabs.leadbase.entra-guest-scope="1" \
      com.aeternatechlabs.leadbase.outreach-sourcing="1"
ENV GIT_SHA=$GIT_SHA
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]
