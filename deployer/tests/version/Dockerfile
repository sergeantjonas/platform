# A version of a small project, with a fault built in.
ARG NODE_VERSION
FROM node:${NODE_VERSION}-trixie-slim
# The migration talks to the database through psql, so the images need no packages of Node.
RUN apt-get update \
    && apt-get install --yes --no-install-recommends postgresql-client \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.mjs ./
COPY migrate.ts src/server/
USER node
# Not the one of Node, which would take a program that is not there for a script.
ENTRYPOINT []
ARG FAULT
ARG COMMIT
ENV FAULT=$FAULT COMMIT=$COMMIT
LABEL org.opencontainers.image.revision=$COMMIT
CMD ["node", "server.mjs"]
