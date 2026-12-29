FROM grafana/alloy:v1.23.0@sha256:b209f37fad4426ba7ce4bc9911a5b4db3d369502543558845c7d3699fd48fb74
COPY collector/config.alloy /etc/alloy/config.alloy

ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO

# Its own page is only for who is on the server.
CMD ["run", "/etc/alloy/config.alloy", "--storage.path=/data", "--disable-reporting", \
     "--server.http.listen-addr=127.0.0.1:2204"]
