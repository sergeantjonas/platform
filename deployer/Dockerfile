# check=skip=InvalidDefaultArgInFrom

# Built through `pnpm run build`, which passes the Node version and the commit.
# Node's version is written down in the root's package.json only, so it has no
# default here and a plain `docker build` stops at the first line.
ARG NODE_VERSION

FROM docker:29.8.2-cli AS docker

FROM node:${NODE_VERSION}-trixie-slim
# ssh is for the server's list, which is in a private repo. tini passes a stop on
# to Node and cleans up after commands that were cut off, which Node does not do
# as the first process of a container.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates git openssh-client tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=docker /usr/local/bin/docker /usr/local/bin/
COPY --from=docker /usr/local/libexec/docker/cli-plugins/docker-compose /usr/local/libexec/docker/cli-plugins/
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY src src

# Last, so a new commit rebuilds nothing above.
ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO

# As root: it needs Docker's socket, and that is the same as root on the server.
ENTRYPOINT ["tini", "--"]
CMD ["node", "src/main.ts"]
