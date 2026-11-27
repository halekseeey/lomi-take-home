# Build context is the repo root: docker build -f apps/web/Dockerfile .
FROM node:24-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable && corepack prepare pnpm@10.34.9 --activate

FROM base AS pruner
WORKDIR /repo
RUN npm install -g turbo@2.11.13
COPY . .
RUN turbo prune @lomi/web --docker

FROM base AS build
WORKDIR /repo
COPY --from=pruner /repo/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /repo/out/full/ .
# Build-time API base URL. The default goes through the nginx proxy, so the browser stays
# on one origin and needs no CORS.
ARG VITE_API_URL=/api
ENV VITE_API_URL=$VITE_API_URL
RUN pnpm turbo build --filter=@lomi/web

FROM nginx:1.29-alpine AS runtime
# Runtime setting: where /api is proxied to. The nginx image fills the template at start.
ENV API_UPSTREAM=http://api:3000
COPY apps/web/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 80
