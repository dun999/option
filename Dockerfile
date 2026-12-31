# The whole venue in one container: website, fee relay, price keeper and
# dealers. Keys, the dealers' notes and pending expiries live on the volume.
FROM node:24-slim AS build
WORKDIR /app
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && rm -rf .next/cache && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOST=0.0.0.0 PORT=3147 \
    KEY_FILE=build/keys.env
COPY --from=build /app /app
VOLUME /app/build
EXPOSE 3147
HEALTHCHECK --interval=30s --start-period=180s CMD \
  ["node", "-e", "fetch('http://127.0.0.1:' + process.env.PORT + '/api/dealers').then(async (r) => process.exit((await r.json()).length ? 0 : 1), () => process.exit(1))"]
# A new volume belongs to root. Hand it over, then drop every privilege.
CMD ["sh", "-c", "mkdir -p build && chown -R node:node build && exec setpriv --reuid=node --regid=node --init-groups node --import tsx scripts/live.ts --built"]
