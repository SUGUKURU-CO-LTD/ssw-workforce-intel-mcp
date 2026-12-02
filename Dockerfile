# Multi-stage production Dockerfile for 日本の外国人雇用・賃金と単価データ (Japan Foreign Workforce Wage & Pricing Data) / ssw-workforce-intel-mcp
# Base: Node.js 22 Bookworm Slim

FROM node:22-bookworm-slim AS builder

WORKDIR /app

# Enable Corepack and pin pnpm compatible with lockfileVersion 9.0
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

COPY package.json pnpm-lock.yaml tsconfig.json ./
RUN pnpm install --frozen-lockfile

COPY src ./src
COPY data ./data
COPY docs/submission/assets ./docs/submission/assets
RUN pnpm run build

# Prune devDependencies for minimal runtime image
RUN pnpm prune --prod

FROM node:22-bookworm-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    PORT=8080 \
    MCP_EDITION=public

COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --from=builder --chown=node:node /app/data ./data

USER node

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
