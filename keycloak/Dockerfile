# check=skip=InvalidDefaultArgInFrom

# Built through `pnpm run build`, which passes the commit, and the Node version that
# the root's package.json names. The folder it is built from is the root of the repo.
# The tags are only here to be read: Docker goes by the digest.
ARG NODE_VERSION

FROM node:${NODE_VERSION}-trixie-slim AS theme
WORKDIR /platform
COPY packages/ui/tokens.css packages/ui/ui.css packages/ui/mode.js packages/ui/
COPY packages/ui/looks packages/ui/looks
COPY keycloak/theme keycloak/theme
COPY keycloak/looks keycloak/looks
RUN node keycloak/theme/build.ts /theme keycloak/looks

FROM adorsys/keycloak-config-cli:6.6.0-26@sha256:1fafe0823820981c5d33d0e7682a27a817f4a178ab6933387a5c2fca366f92f2 AS tool

# The same image as on quay.io, which does not say when a version came out. The bot
# would then wait forever.
FROM keycloak/keycloak:26.8.4@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165
# What `build` takes in. A start is 5 seconds faster with it.
ENV KC_DB=postgres KC_HEALTH_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

# `build` ignores these without a word, so they come after it.
# local: there is one Keycloak. By default it waits up to a minute for its former
# self after it was killed. Sessions are in Postgres either way.
ENV KC_CACHE=local \
    # Nginx is in front of it, and is the only one that can reach it.
    KC_HTTP_ENABLED=true KC_PROXY_HEADERS=xforwarded \
    # Its Postgres takes 20 connections, and by default it may open 100.
    KC_DB_POOL_INITIAL_SIZE=1 KC_DB_POOL_MIN_SIZE=1 KC_DB_POOL_MAX_SIZE=10 \
    # For a memory limit of 768 MB.
    JAVA_OPTS_KC_HEAP="-Xms64m -Xmx256m" \
    # The key that `bring-in` signs in with. Made at the first start only.
    KC_BOOTSTRAP_ADMIN_CLIENT_ID=settings

COPY --from=tool /app/keycloak-config-cli.jar /opt/settings/tool.jar
COPY keycloak/bring-in keycloak/settings.yaml /opt/settings/
COPY --from=theme /theme /opt/keycloak/themes/vyoh

# Last, so a new commit rebuilds nothing above.
ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO

CMD ["start", "--optimized"]
