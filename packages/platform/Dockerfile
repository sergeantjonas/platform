# check=skip=InvalidDefaultArgInFrom

# Built through `pnpm platform verify build`, which passes the Node version and the
# commit. Node's version is written down in package.json only, so it has no
# default here and a plain `docker build` stops at the first line.
ARG NODE_VERSION

FROM node:${NODE_VERSION}-trixie-slim AS tools
WORKDIR /app
# The base image already is the Node that package.json pins, so pnpm must not
# fetch it again, and must not reinstall when a script runs.
ENV CI=true \
    pnpm_config_runtime=false \
    pnpm_config_verify_deps_before_run=false
# A package of the platform can also come from a file in the project. Without
# one, this copies the other three.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml vyoh-*.tgz ./
RUN npm install --global --no-fund --no-update-notifier \
    "$(node -p "require('./package.json').packageManager.split('+')[0]")"

FROM tools AS dependencies
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --prod --frozen-lockfile --store-dir /pnpm-store

FROM tools AS page
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store
COPY index.html vite.config.ts tsconfig.web.json ./
COPY public public
COPY src/contract src/contract
COPY src/web src/web
RUN pnpm run build

FROM node:${NODE_VERSION}-trixie-slim
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000
COPY --from=dependencies /app/node_modules node_modules
COPY package.json ./
COPY src/contract src/contract
COPY src/server src/server
COPY --from=page /app/dist/web dist/web
# The files stay root's, so the server cannot change its own code.
USER node
EXPOSE 3000

# Last, so a new commit rebuilds nothing above.
ARG COMMIT
ARG REPO
ARG DATABASE
ENV COMMIT=$COMMIT
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO \
      gg.vyoh.database=$DATABASE

# No HEALTHCHECK: whoever runs the image defines it, so an older image is
# checked the same way as a new one.
CMD ["node", "src/server/main.ts"]
