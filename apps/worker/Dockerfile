# Build context is the repo root: docker build -f apps/worker/Dockerfile .
FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

# Reduces the monorepo to this app and its workspace dependencies.
FROM base AS pruner
WORKDIR /repo
RUN npm install -g turbo@2.11.13
COPY . .
RUN turbo prune @lomi/worker --docker

# Full install and build.
FROM base AS build
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
# prisma generate only needs DATABASE_URL to exist, not to be reachable. Turbo drops
# undeclared variables in strict mode, so loose mode lets the placeholder through.
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm turbo build --env-mode=loose --filter=@lomi/worker
# Production dependencies and built workspace packages only. Scripts are skipped because the
# Prisma client is generated above and ships inside packages/db/dist.
RUN pnpm --filter @lomi/worker deploy --prod --legacy --ignore-scripts /out

# No pnpm, no sources, no tests: only what "node dist/index.js" needs.
FROM node:24-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /out/package.json ./
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/dist ./dist

USER node
# The worker handles SIGTERM itself, so node runs as the main process without a shell.
CMD ["node", "dist/index.js"]
