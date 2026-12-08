# The tools of the PROJ round trip (see README.md): PROJ's command-line tools from PROJ's own image, Node for the
# generator and the tests, Python, sqlite3 and CMake to build proj.db from PROJ's data as PROJ does, and PROJ's
# data/sql and EPSG import script at a chosen commit.
ARG PROJ_VERSION=9.9.0
ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS node

FROM ghcr.io/osgeo/proj:${PROJ_VERSION}

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates cmake curl git python3 sqlite3 unzip \
  && rm -rf /var/lib/apt/lists/*

COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
  && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx

# PROJ's data/sql, data/sql_filelist.cmake and scripts/build_db.py at PROJ_DATA_REF (a commit, branch or tag). The
# default carries EPSG v13.108; "master" takes PROJ's latest data.
ARG PROJ_DATA_REF=4f4929049efe67d9f3a3ea3bfed7c243020d1c23
RUN mkdir -p /opt/proj-src \
  && curl -fsSL "https://codeload.github.com/OSGeo/PROJ/tar.gz/${PROJ_DATA_REF}" \
    | tar -xz -C /opt/proj-src --strip-components=1 --wildcards \
      '*/data/sql/*' '*/data/sql_filelist.cmake' '*/scripts/build_db.py' \
  && echo "${PROJ_DATA_REF}" >/opt/proj-src/REF

ENV PROJ_SRC=/opt/proj-src \
  PROJ_NETWORK=OFF \
  HOME=/tmp \
  npm_config_cache=/tmp/.npm \
  npm_config_update_notifier=false

RUN node --version && npm --version && proj 2>&1 | head -1 && python3 --version && sqlite3 --version

WORKDIR /repo
