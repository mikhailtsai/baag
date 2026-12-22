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
RUN mkdir test-results && chown node:node test-results
COPY --from=build /app .
USER node
CMD ["node","tests/browser.ts"]

FROM chromium AS verifier
COPY --from=packages /app/node_modules/playwright-core ./node_modules/playwright-core
COPY package.json ./
COPY src/site-policy.ts ./src/site-policy.ts
COPY src/runner/verify.ts ./src/runner/verify.ts
ENV BAAG_BROWSER_CONTAINER=1
USER node
CMD ["node","src/runner/verify.ts"]

FROM build AS dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM base
ENV NODE_ENV=production BAAG_BIND=0.0.0.0
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src/ ./src/
COPY scripts/maintenance.ts ./scripts/maintenance.ts
RUN mkdir .data && chown node:node .data
USER node
EXPOSE 7410
CMD ["node","src/server.ts"]
