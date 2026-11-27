# One-shot migrate image: prisma migrate deploy, then the idempotent seed.
# Build context is the repo root: docker build -f packages/db/Dockerfile .
FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
# The Prisma schema engine needs OpenSSL.
RUN apk add --no-cache openssl && corepack enable && corepack prepare pnpm@10.34.9 --activate

FROM base AS pruner
WORKDIR /repo
RUN npm install -g turbo@2.11.13
COPY . .
RUN turbo prune @lomi/db --docker

# Keeps dev dependencies on purpose: the Prisma CLI is one of them.
FROM base AS migrate
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
# prisma generate only needs DATABASE_URL to exist, not to be reachable. Turbo drops
# undeclared variables in strict mode, so loose mode lets the placeholder through.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm turbo build --env-mode=loose --filter=@lomi/db
# The only image with the fixtures; the seed reads them through FIXTURES_DIR.
COPY fixtures /app/fixtures
ENV FIXTURES_DIR=/app/fixtures

USER node
WORKDIR /repo/packages/db
# Calls the Prisma binary directly: "pnpm exec" would make corepack download pnpm at start.
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && node dist/seed.js"]
