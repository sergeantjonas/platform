# A version of a small project, with a fault built in.
ARG NODE_VERSION
FROM node:${NODE_VERSION}-trixie-slim
WORKDIR /app
COPY server.mjs ./
USER node
ARG FAULT
ARG COMMIT
ENV FAULT=$FAULT COMMIT=$COMMIT
LABEL org.opencontainers.image.revision=$COMMIT
CMD ["node", "server.mjs"]
