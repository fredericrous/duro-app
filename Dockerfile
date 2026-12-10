FROM node:24-alpine3.25 AS builder
WORKDIR /app
# holds-until: the base is bumped past Alpine 3.25, or Alpine rebuilds a pinned
# package and drops its old -rN from the 3.25 index; re-pin then (hadolint DL3018).
RUN apk add --no-cache python3=3.14.11-r0 make=4.4.1-r4 g++=15.2.0-r9
COPY package.json pnpm-lock.yaml .npmrc ./
# Base registry → in-cluster Verdaccio mirror in CI (all deps are public npm,
# incl. the scoped packages). Public default keeps local builds working.
ARG NPM_REGISTRY=https://registry.npmjs.org/
RUN npm_config_registry="$NPM_REGISTRY" npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
RUN npm_config_registry="$NPM_REGISTRY" pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build

# Prod-only deps in their own stage so the runtime image is just
# node + node_modules + build artifacts — no package manager.
FROM node:24-alpine3.25 AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml .npmrc ./
ARG NPM_REGISTRY=https://registry.npmjs.org/
RUN npm_config_registry="$NPM_REGISTRY" npm install -g "pnpm@$(node -p "require('./package.json').packageManager.split('@')[1]")"
RUN npm_config_registry="$NPM_REGISTRY" pnpm install --frozen-lockfile --prod

FROM node:24-alpine3.25
RUN adduser -u 1001 -D appuser
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/build ./build
COPY --from=builder /app/package.json ./package.json
RUN mkdir -p /db && chown appuser:appuser /db
# Numeric so a pod with runAsNonRoot can prove the user is non-root: the
# kubelet refuses "image has non-numeric user" and never starts the container
# (hit by the in-cluster migration check on 2026-09-21).
USER 1001
EXPOSE 3000
# Direct node invocation against react-router-serve's bin entry —
# no package manager at runtime.
CMD ["node", "./node_modules/@react-router/serve/bin.js", "./build/server/index.js"]
