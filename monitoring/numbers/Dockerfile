FROM prom/prometheus:v3.17.0@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c
COPY numbers/prometheus.yaml /etc/prometheus/prometheus.yml

ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO

# The limits on questions keep them from filling its 256 MB.
CMD ["--config.file=/etc/prometheus/prometheus.yml", "--storage.tsdb.path=/prometheus", \
     "--storage.tsdb.retention.time=180d", "--storage.tsdb.retention.size=5GB", \
     "--web.enable-remote-write-receiver", \
     "--query.timeout=10s", "--query.max-samples=5000000", \
     "--query.max-concurrency=2"]
