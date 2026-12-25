# Build from the repository root: docker build -f history/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
# The registry's sign-in, database and file store code is compiled in, and finds its packages in its own folder.
COPY registry/package.json registry/
COPY history/package.json history/tsconfig.json history/
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY registry/src registry/src
COPY history/src history/src
RUN pnpm --filter ./history build && pnpm --filter ./history deploy --legacy --prod --ignore-scripts /out

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /out/node_modules node_modules
COPY --from=build /app/history/dist dist
COPY history/package.json history/schema.sql ./
USER node
CMD ["node", "dist/history/src/server.js"]
