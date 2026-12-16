FROM node:22-alpine AS base
# Prismaのスキーマエンジンが使うOpenSSL
RUN apk add --no-cache openssl
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app

# npm ciのpostinstallでprisma generateが走るため、スキーマも先にコピーする
FROM base AS deps
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci

FROM base AS builder
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/generated ./generated
COPY . .
# src/lib/db/client.tsが読み込み時にDATABASE_URLを要求するため、ビルド中だけダミーを渡す（接続はしない）
RUN DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build npm run build

# 起動前にマイグレーションを一度だけ適用する（compose.yamlのmigrate）。
# seed（docker compose --profile migrate run --rm migrate npx prisma db seed）も実行できるようにsrcを含める
FROM base AS migrate
ENV NODE_ENV=production
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/generated ./generated
COPY package.json tsconfig.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

# Webアプリ本体。ターゲット未指定のdocker buildではこのステージになる
FROM base AS runner
ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server.js"]
