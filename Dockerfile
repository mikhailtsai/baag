FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app

FROM base AS packages
COPY package*.json ./
RUN npm ci --no-audit --no-fund

FROM packages AS build
COPY . .
RUN npm run build && npm test

FROM base AS chromium
RUN apk add --no-cache chromium
ENV CHROMIUM_PATH=/usr/bin/chromium

FROM chromium AS browser
COPY --from=build /app .
# COPY preserves restrictive checkout modes. Keep code root-owned and
# readable by the runtime user, and create writable state separately.
RUN chmod -R a+rX . && mkdir test-results && chown node:node test-results
USER node
CMD ["node","tests/browser.ts"]

FROM base AS product
COPY --from=packages /app/node_modules/@jitl ./node_modules/@jitl
COPY --from=packages /app/node_modules/quickjs-emscripten ./node_modules/quickjs-emscripten
COPY --from=packages /app/node_modules/quickjs-emscripten-core ./node_modules/quickjs-emscripten-core
COPY --from=packages /app/node_modules/zod ./node_modules/zod
COPY src/product/ ./src/product/
COPY package.json ./
COPY src/site-policy.ts src/process-lock.ts src/limits.ts ./src/
RUN chmod -R a+rX package.json src
USER node
EXPOSE 7420
CMD ["node","src/product/server.ts"]

FROM chromium AS verifier
COPY --from=packages /app/node_modules/playwright-core ./node_modules/playwright-core
COPY --from=product /app .
COPY src/runner/verify.ts ./src/runner/verify.ts
RUN chmod -R a+rX src/runner
ENV BAAG_BROWSER_CONTAINER=1
USER node
CMD ["node","src/runner/verify.ts"]

FROM build AS dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM base AS runner
COPY --from=dependencies /app/node_modules ./node_modules
COPY package.json ./
COPY src/ ./src/
RUN chmod -R a+rX package.json src node_modules && \
    mkdir -p /state/identity && chmod 700 /state/identity && chown -R node:node /state
ENV BAAG_RUNNER_DIR=/state/identity NODE_ENV=production
USER node
ENTRYPOINT ["node","src/runner/client.ts"]

FROM base
LABEL org.opencontainers.image.source="https://github.com/mikhailtsai/baag" org.opencontainers.image.licenses="Apache-2.0"
ENV NODE_ENV=production BAAG_BIND=0.0.0.0
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src/ ./src/
COPY scripts/maintenance.ts scripts/volume.sh ./scripts/
RUN chmod -R a+rX package.json src scripts dist node_modules && \
    mkdir .data && chown node:node .data
USER node
EXPOSE 7410
CMD ["node","src/server.ts"]
