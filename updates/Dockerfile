# What `updates.yml` runs: Renovate, with our settings and the one script that it
# may call. Renovate is about a thousand packages of others, so it is pinned by
# digest. It proposes its own next version here, as in every Dockerfile. In a
# workflow it could not, because the App may not change those.
#
# The folder it is built from is the root of the repo.
FROM renovate/renovate:45.52.0@sha256:3d0dc5c3bd2a87dec65df7c7077b3f11d4218454db54036dedbbb47f5ec552d9
COPY updates/config.ts updates/fit-drizzle.ts /platform/updates/
COPY packages/platform/src/lib/drizzle.ts /platform/packages/platform/src/lib/
ENV RENOVATE_CONFIG_FILE=/platform/updates/config.ts
