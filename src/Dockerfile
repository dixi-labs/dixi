# Dixi — app runtime image. Only Node is needed: Python is not installed because PPTX export (deck/) needs
# each client's own template and there is no shared one yet — the PPTX export button reports a clear error instead of failing silently.
# Two steps: the first turns the TypeScript of app/ into JavaScript (app/build.mjs) and is thrown away; the second is the image that
# ships, with neither the compiler nor a type in it.
FROM node:22.24.0-bookworm-slim AS build
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY app/ ./
RUN DIXI_NO_LINK=1 node build.mjs /out

FROM node:22.24.0-bookworm-slim
ENV NODE_ENV=production \
    PORT=8080 \
    DIXI_BIND=0.0.0.0 \
    WORK_DIR=/data \
    DATA_DIR=/data/_data \
    MAX_PERIODS=24 \
    DBX_STORE=0 \
    APP_BRAND_DIR=brand
# Security: the base tag can lag behind Debian's security updates (a scan of the shipped image found 16 packages with
# a fix available). Apply them at build time; the few packages with no fix yet stay until Debian publishes one.
RUN apt-get update && apt-get -y --no-install-recommends upgrade && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# Libraries of the connections (Connections page): pg, mysql2, mssql, oracledb, DuckDB. Versions are pinned
# in package.json + package-lock.json; npm ci installs EXACTLY that tree. Placed before the app itself so code changes
# do not reinstall; the build machine's node_modules is blocked by .dockerignore so it never leaks in.
COPY app/package.json app/package-lock.json /app/
# Dixi never runs npm/npx/corepack/yarn at runtime. They ship inside the Node base image with their own bundled
# libraries (tar, brace-expansion, cross-spawn…: 35 of the 60 HIGH/CRITICAL findings of 14.12.2026), so delete them
# right after the install, in the same layer.
# DuckDB (files on S3 / Google Cloud Storage) comes twice, for glibc and for musl; this image is Debian, so the copy for musl (92 MB) goes too.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force \
 && rm -rf node_modules/@duckdb/node-bindings-linux-*-musl /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* /root/.npm \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=build /out/ /app/
# Skills for the «Build with AI» plugin, zipped per request with this installation's address (app/ai/claude-kit.ts).
COPY integrations/claude-plugin/ /app/claude-plugin/
# Getting started → «Load samples»: three finished demo reports and one refreshable package, all fictional data.
COPY samples/dist/ /app/samples/static/
COPY samples/sales-package/ /app/samples/sales-package/
# Setup guides shown inside Dixi at help/<name> (app/system/help.ts) — the same files that ship in the package.
COPY docs/customer/ /app/help/
RUN mkdir -p /data && chown -R node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "-r", "./dixi-auth.js", "server.js"]
