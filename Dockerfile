# multi stage to build tube archivist
# build python wheel, download and extract ffmpeg, copy into final image

FROM node:24.14.1-alpine AS npm-builder
COPY frontend/package.json frontend/package-lock.json /
RUN npm ci

FROM node:24.14.1-alpine AS node-builder

# RUN npm config set registry https://registry.npmjs.org/

COPY --from=npm-builder ./node_modules /frontend/node_modules
COPY ./frontend /frontend
WORKDIR /frontend

RUN npm run build:deploy

WORKDIR /

# First stage to build python wheel
FROM python:3.13.11-slim-trixie AS builder

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential gcc libldap2-dev libsasl2-dev libssl-dev git

# pip >= 26.2.2 (emSign ECC Root CA - G3 distrust, 2026-10). The base image's pip trusts the
# revoked root through its own vendored certifi, so the first upgrade is a hash-pinned wheel.
RUN python -m pip install --no-cache-dir --upgrade "pip @ https://files.pythonhosted.org/packages/3f/06/3e4420302363fbb71be3c7f35ce042f54bfca330e3e66b3a2e3c4cca579f/pip-26.2.2-py3-none-any.whl#sha256=fd7f4dfa8190e014013b9f08f3e973f4e4c26ffd179a204895533a7254813a70"

# install requirements
COPY ./backend/requirements.txt /requirements.txt
RUN pip install --user -r requirements.txt
# fail the build when a runtime import is missing that the dev requirements
# would hide in CI (fork-v0.6.0: kombu's redis transport without packaging)
RUN python -c "import kombu.transport.redis, celery.bin.celery, django_celery_beat, uvicorn, yt_dlp"

# build ffmpeg
FROM python:3.13.11-slim-trixie AS ffmpeg-builder

ARG TARGETPLATFORM

COPY docker_assets/ffmpeg_download.py ffmpeg_download.py
RUN python ffmpeg_download.py $TARGETPLATFORM

# build final image
FROM python:3.13.11-slim-trixie AS tubearchivist

ARG INSTALL_DEBUG
# the fork-vX.Y.Z tag this image is built from (fork_image.yml)
ARG TA_FORK_VERSION=fork-dev

ENV PYTHONUNBUFFERED=1
ENV TA_FORK_VERSION=$TA_FORK_VERSION

# deno 2.9.7, multi-arch index digest
COPY --from=denoland/deno:bin-2.9.7@sha256:bc5aa4466e21b6d3021226a85ba2e1911f7c386254d97b9d797903ab74edace2 /deno /usr/local/bin/deno

# copy build requirements
COPY --from=builder /root/.local /root/.local
ENV PATH=/root/.local/bin:$PATH

# copy ffmpeg
COPY --from=ffmpeg-builder ./ffmpeg/ffmpeg /usr/bin/ffmpeg
COPY --from=ffmpeg-builder ./ffprobe/ffprobe /usr/bin/ffprobe

# pip >= 26.2.2 in the shipped image too, same hash-pinned wheel (emSign ECC Root CA - G3 distrust, 2026-10)
RUN python -m pip install --no-cache-dir --upgrade "pip @ https://files.pythonhosted.org/packages/3f/06/3e4420302363fbb71be3c7f35ce042f54bfca330e3e66b3a2e3c4cca579f/pip-26.2.2-py3-none-any.whl#sha256=fd7f4dfa8190e014013b9f08f3e973f4e4c26ffd179a204895533a7254813a70"

# install distro packages needed. ca-certificates is named so the OS bundle is upgraded here
# even when the pinned python base tag was built before the emSign ECC Root CA - G3 distrust.
RUN apt-get clean && apt-get -y update && apt-get -y install --no-install-recommends \
    ca-certificates \
    nginx \
    atomicparsley \
    tini \
    postgresql-client \
    curl && rm -rf /var/lib/apt/lists/*

# install debug tools for testing environment
RUN if [ "$INSTALL_DEBUG" ] ; then \
    apt-get -y update && apt-get -y install --no-install-recommends \
    vim htop bmon net-tools iputils-ping procps lsof \
    && pip install --user ipython pytest pytest-django \
    ; fi

# make folders
RUN mkdir /cache /youtube /app

# copy config files
COPY docker_assets/nginx.conf /etc/nginx/sites-available/default
RUN sed -i 's/^user www\-data\;$/user root\;/' /etc/nginx/nginx.conf

# copy application into container
COPY ./backend /app
COPY ./docker_assets/run.sh /app
COPY ./docker_assets/backend_start.py /app
COPY ./docker_assets/beat_auto_spawn.sh /app

COPY --from=node-builder ./frontend/dist /app/static

# volumes
VOLUME /cache
VOLUME /youtube

# start
WORKDIR /app
EXPOSE 8000

RUN chmod +x ./run.sh

ENTRYPOINT ["/bin/tini", "--"]
CMD ["./run.sh"]
