# The bot has to raise both together, as it does with every image of one name.
FROM grafana/grafana:13.4.1@sha256:5733544633c2af3000acf7cb689848aaa9a87f8562d15e3f27b3f0f1341263a7 AS full

# Without the sources that we do not have, which are 570 MB.
FROM grafana/grafana:13.4.1-slim@sha256:71d6021847b5a4699e9cc1559a90325e978189fff475cd5008d8e7be248dfe91
COPY --from=full /usr/share/grafana/data/plugins-bundled/prometheus /usr/share/grafana/data/plugins-bundled/prometheus
# Grafana wants this one to be there, and says so at every start.
COPY --from=full /usr/share/grafana/data/plugins-bundled/canvas /usr/share/grafana/data/plugins-bundled/canvas
# Its own folder for plugins is under the data, which is empty at every start.
ENV GF_PATHS_PLUGINS=/opt/plugins
USER root
RUN grafana cli --pluginsDir /opt/plugins plugins install victoriametrics-logs-datasource 0.36.1
USER grafana
COPY grafana/provisioning /etc/grafana/provisioning
COPY grafana/pages /etc/grafana/pages

# Nginx asks who is there. Whoever gets past it may look at everything, and what they change
# is gone at the next start.
ENV GF_AUTH_ANONYMOUS_ENABLED=true \
    GF_AUTH_ANONYMOUS_ORG_ROLE=Editor \
    GF_AUTH_DISABLE_LOGIN_FORM=true \
    GF_AUTH_BASIC_ENABLED=false \
    GF_SECURITY_DISABLE_INITIAL_ADMIN_CREATION=true \
    # Also for who is not signed in, or another site could send a request along.
    GF_SECURITY_CSRF_ALWAYS_CHECK=true \
    GF_SERVER_ROOT_URL=https://logs.vyoh.gg/ \
    # A button that puts a page on somebody else's site.
    GF_SNAPSHOTS_EXTERNAL_ENABLED=false \
    # Pulse tells what is wrong.
    GF_UNIFIED_ALERTING_ENABLED=false \
    # Would need a connection that stays open through nginx.
    GF_LIVE_MAX_CONNECTIONS=0 \
    # It downloads these at every start.
    GF_PLUGINS_PREINSTALL_DISABLED=true \
    GF_ANALYTICS_REPORTING_ENABLED=false \
    GF_ANALYTICS_CHECK_FOR_UPDATES=false \
    GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false \
    GF_NEWS_NEWS_FEED_ENABLED=false \
    GF_LOG_LEVEL=warn

ARG COMMIT
ARG REPO
LABEL org.opencontainers.image.revision=$COMMIT \
      org.opencontainers.image.source=$REPO
