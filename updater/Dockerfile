# 1.5.113: UPC updater. Small image with the Docker CLI and Compose; it rebuilds UPC through the
# Docker socket when an administrator starts an update or a rollback in the portal.
FROM alpine:3.21
RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx curl rsync sqlite tar ca-certificates coreutils
COPY upc-updater.sh /usr/local/bin/upc-updater.sh
RUN sed -i 's/\r$//' /usr/local/bin/upc-updater.sh && chmod 0755 /usr/local/bin/upc-updater.sh
ENTRYPOINT ["/usr/local/bin/upc-updater.sh"]
