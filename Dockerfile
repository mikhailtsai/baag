FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app

FROM base AS packages
COPY package*.json ./
RUN npm ci --no-audit --no-fund

FROM packages AS build
COPY . .
RUN npm run build && npm test

FROM base AS browser
RUN apk add --no-cache chromium
ENV CHROMIUM_PATH=/usr/bin/chromium
COPY --from=build /app .
# COPY preserves restrictive checkout modes. Keep code root-owned and
# readable by the runtime user, and create writable state separately.
RUN chmod -R a+rX . && mkdir test-results && chown node:node test-results
USER node
CMD ["node","tests/browser.ts"]

FROM build AS dependencies
RUN npm prune --omit=dev --no-audit --no-fund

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
