# Build from the repository root: docker build -f registry/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY registry/package.json registry/tsconfig.json registry/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY src src
COPY registry/src registry/src
RUN pnpm --filter ./registry build && pnpm --filter ./registry deploy --legacy --prod --ignore-scripts /out

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out/node_modules node_modules
COPY --from=build /app/registry/dist dist
COPY registry/package.json registry/schema.sql ./
COPY registry/public public
USER node
# The signer is the same image run as its own job, under its own identity: node dist/registry/src/signer.js
CMD ["node", "dist/registry/src/server.js"]
