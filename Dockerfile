FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-alpine AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_NO_WARNINGS=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV ACCOUNTAI_DATA_DIR=/app/data
RUN apk add --no-cache su-exec && addgroup -S accountai && adduser -S accountai -G accountai && mkdir -p /app/data && chown accountai:accountai /app/data
COPY --from=build --chown=accountai:accountai /app/.next/standalone ./
COPY --from=build --chown=accountai:accountai /app/.next/static ./.next/static
COPY --from=build --chown=accountai:accountai /app/public ./public
COPY --from=build --chown=accountai:accountai /app/scripts ./scripts
RUN sed -i 's/\r$//' ./scripts/docker-entrypoint.sh && chmod +x ./scripts/docker-entrypoint.sh
VOLUME ["/app/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD wget -q -O /dev/null http://127.0.0.1:3000/login || exit 1
ENTRYPOINT ["/app/scripts/docker-entrypoint.sh"]
CMD ["node", "server.js"]
