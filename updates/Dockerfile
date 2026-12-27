# What `updates.yml` runs: Renovate, with our settings and the one script that it
# may call. Renovate is about a thousand packages of others, so it is pinned by
# digest. It proposes its own next version here, as in every Dockerfile. In a
# workflow it could not, because the App may not change those.
#
# The folder it is built from is the root of the repo.
FROM renovate/renovate:45.51.0@sha256:0e5df769fac0af59861dea49322011caf1fbb52782e45202c541eaf1490645a2
COPY updates/config.ts updates/fit-drizzle.ts /platform/updates/
COPY packages/platform/src/lib/drizzle.ts /platform/packages/platform/src/lib/
ENV RENOVATE_CONFIG_FILE=/platform/updates/config.ts
