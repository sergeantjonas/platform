FROM haproxy:3.5.2-alpine3.25@sha256:18fa3042158162bc4864a6bd2a2f21e39eb3f3bf612ecc0733c9727c05aff3ca
COPY filter/haproxy.cfg /usr/local/etc/haproxy/haproxy.cfg
USER root

ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO
