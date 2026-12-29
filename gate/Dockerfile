# check=skip=InvalidDefaultArgInFrom

# Built through `pnpm run build`, which passes the commit, and the Node version that
# the root's package.json names. The folder it is built from is the root of the repo.
# The tag is only here to be read: Docker goes by the digest.
ARG NODE_VERSION

FROM node:${NODE_VERSION}-trixie-slim AS pages
WORKDIR /platform
COPY packages/ui/tokens.css packages/ui/ui.css packages/ui/mode.js packages/ui/
COPY packages/ui/looks packages/ui/looks
COPY keycloak/theme keycloak/theme
COPY gate/pages gate/pages
RUN node gate/pages/build.ts /pages

# It has no shell, and runs as user 65532.
FROM quay.io/oauth2-proxy/oauth2-proxy:v7.15.6@sha256:c3415e8660af553f5e18f5d90db050614c02493c0ac6260ac59442f6d9b12048
COPY gate/gate.cfg /etc/gate/gate.cfg
COPY --from=pages /pages /etc/gate/pages

# Last, so a new commit rebuilds nothing above.
ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO

CMD ["--config=/etc/gate/gate.cfg"]
