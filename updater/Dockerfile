# 1.5.113: UPC updater. Small image with the Docker CLI and Compose; it rebuilds UPC through the
# Docker socket when an administrator starts an update or a rollback in the portal.
# 1.5.153: Alpine 3.24 (3.21 no longer gets security fixes). Way back: UPDATER_ALPINE=3.21 in .env, then rebuild.
ARG UPDATER_ALPINE=3.24
FROM alpine:${UPDATER_ALPINE}
# 1.5.141: jq, openssl and unzip for the signed update feed (feed.sh)
RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx curl rsync sqlite tar ca-certificates coreutils jq openssl unzip
COPY upc-updater.sh feed.sh /usr/local/bin/
RUN sed -i 's/\r$//' /usr/local/bin/upc-updater.sh /usr/local/bin/feed.sh && chmod 0755 /usr/local/bin/upc-updater.sh /usr/local/bin/feed.sh
ENTRYPOINT ["/usr/local/bin/upc-updater.sh"]
