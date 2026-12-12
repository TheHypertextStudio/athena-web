# syntax=docker/dockerfile:1
# Default matches `.node-version`, which CI passes explicitly as this build arg.
ARG NODE_VERSION=24
FROM node:${NODE_VERSION}-alpine AS base
ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"
# Corepack stopped shipping in Node 25. Install the compatible shim explicitly, then let the
# root packageManager field select the repository-pinned pnpm release.
RUN npm install --global corepack@0.35.0 && corepack enable pnpm

# Prune to @docket/admin + its workspace deps.
FROM base AS pruner
WORKDIR /app
COPY . .
# Pruned with the turbo this repository pins, read from the root manifest, so the pruner
# can never be a different release from the one that wrote the turbo.json it parses.
RUN pnpm dlx turbo@"$(node -p "require('./package.json').devDependencies.turbo")" prune @docket/admin --docker

FROM base AS builder
WORKDIR /app
# Copy the pruned source before install so pnpm's patch verification sees the final files.
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/full/ .
COPY --from=pruner /app/scripts/install-git-guardrails.sh ./scripts/install-git-guardrails.sh
RUN --mount=type=secret,id=github_token,env=NODE_AUTH_TOKEN,required=true \
    --mount=type=tmpfs,target=/run/registry \
    printf '%s\n' '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}' >/run/registry/npmrc \
    && NPM_CONFIG_USERCONFIG=/run/registry/npmrc pnpm install --frozen-lockfile
ARG API_URL
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_APP_URL
ARG NEXT_PUBLIC_PASSKEY_RP_ID
ENV API_URL=$API_URL
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
ENV NEXT_PUBLIC_PASSKEY_RP_ID=$NEXT_PUBLIC_PASSKEY_RP_ID
ENV NODE_ENV=production
ENV APP_MODE=production
# `next build` type-checks the whole admin graph, which needs more than 3 GiB of heap since
# the shared packages grew. The Build job in CI passes with Node's ~4 GiB default; 6 GiB leaves room.
RUN NODE_OPTIONS=--max-old-space-size=6144 pnpm --filter=@docket/admin build

FROM node:${NODE_VERSION}-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
COPY --from=builder /app/apps/admin/.next/standalone ./
COPY --from=builder /app/apps/admin/.next/static ./apps/admin/.next/static
COPY --from=builder /app/apps/admin/public ./apps/admin/public
EXPOSE 8080
ENV PORT=8080
CMD ["node", "apps/admin/server.js"]
