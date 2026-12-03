FROM node:24-slim AS base
WORKDIR /app

FROM base AS toolchain
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

FROM toolchain AS dev
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY . .

FROM dev AS build
RUN npm run build

FROM toolchain AS prod-deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-fund --no-audit

FROM node:24-slim AS runtime
LABEL org.opencontainers.image.title="Deadletter" \
    org.opencontainers.image.description="A local SMTP inbox that checks how emails render across mail clients." \
    org.opencontainers.image.source="https://github.com/Tommasv/deadletter" \
    org.opencontainers.image.licenses="MIT" \
    org.opencontainers.image.version="0.1.0"
ENV NODE_ENV=production \
    DEADLETTER_DATA_DIR=/app/data
WORKDIR /opt/deadletter
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY resources ./resources
COPY package.json ./
ENV DEADLETTER_CANIEMAIL_FILE=/opt/deadletter/resources/caniemail.json
RUN printf '#!/bin/sh\nexec node /opt/deadletter/dist/server/cli.js "$@"\n' > /usr/local/bin/deadletter \
    && chmod +x /usr/local/bin/deadletter \
    && mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 1025 8025
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
    CMD node -e "fetch('http://127.0.0.1:8025/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "/opt/deadletter/dist/server/main.js"]
