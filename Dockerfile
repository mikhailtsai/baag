FROM node:24-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS base
WORKDIR /app

FROM base AS build
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build && npm test

FROM base AS browser
RUN apk add --no-cache chromium && mkdir test-results && chown node:node test-results
COPY --from=build /app .
ENV CHROMIUM_PATH=/usr/bin/chromium
USER node
CMD ["node","tests/browser.ts"]

FROM build AS dependencies
RUN npm prune --omit=dev --no-audit --no-fund

FROM base
ENV NODE_ENV=production BAAG_BIND=0.0.0.0
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY src/ ./src/
RUN mkdir .data && chown node:node .data
USER node
EXPOSE 7410
CMD ["node","src/server.ts"]
