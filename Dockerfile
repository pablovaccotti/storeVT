# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base
WORKDIR /app
ENV NODE_ENV=development \
    PRISMA_SKIP_POSTINSTALL_GENERATE=true

RUN apt-get update -y \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/admin/package.json ./apps/admin/package.json
COPY apps/storefront/package.json ./apps/storefront/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/validation/package.json ./packages/validation/package.json

RUN set -eu; \
    npm ci; \
    mkdir -p /tmp/native; \
    npm pack "@rollup/rollup-linux-x64-gnu@$(node -p "require('./node_modules/rollup/package.json').version")" --pack-destination /tmp/native; \
    npm pack "@esbuild/linux-x64@$(node -p "require('./node_modules/esbuild/package.json').version")" --pack-destination /tmp/native; \
    npm pack "@tailwindcss/oxide-linux-x64-gnu@$(node -p "require('./node_modules/@tailwindcss/oxide/package.json').version")" --pack-destination /tmp/native; \
    npm pack "lightningcss-linux-x64-gnu@$(node -p "require('./node_modules/lightningcss/package.json').version")" --pack-destination /tmp/native; \
    mkdir -p node_modules/@rollup/rollup-linux-x64-gnu; \
    tar -xzf /tmp/native/rollup-rollup-linux-x64-gnu-*.tgz -C node_modules/@rollup/rollup-linux-x64-gnu --strip-components=1; \
    mkdir -p node_modules/@esbuild/linux-x64; \
    tar -xzf /tmp/native/esbuild-linux-x64-*.tgz -C node_modules/@esbuild/linux-x64 --strip-components=1; \
    mkdir -p node_modules/@tailwindcss/oxide-linux-x64-gnu; \
    tar -xzf /tmp/native/tailwindcss-oxide-linux-x64-gnu-*.tgz -C node_modules/@tailwindcss/oxide-linux-x64-gnu --strip-components=1; \
    mkdir -p node_modules/lightningcss-linux-x64-gnu; \
    tar -xzf /tmp/native/lightningcss-linux-x64-gnu-*.tgz -C node_modules/lightningcss-linux-x64-gnu --strip-components=1; \
    rm -rf /tmp/native

COPY . .
RUN npx prisma generate

FROM base AS api
EXPOSE 3001
CMD ["npm", "run", "dev", "-w", "apps/api"]

FROM base AS admin
EXPOSE 5174
CMD ["npm", "run", "dev", "-w", "apps/admin", "--", "--host", "0.0.0.0"]

FROM base AS storefront
EXPOSE 5173
CMD ["npm", "run", "dev", "-w", "apps/storefront", "--", "--host", "0.0.0.0"]
