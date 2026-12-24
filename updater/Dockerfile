# 1.5.113: UPC updater. Small image with the Docker CLI and Compose; it rebuilds UPC through the
# Docker socket when an administrator starts an update or a rollback in the portal.
FROM alpine:3.21
# 1.5.141: jq, openssl and unzip for the signed update feed (feed.sh)
RUN apk add --no-cache docker-cli docker-cli-compose docker-cli-buildx curl rsync sqlite tar ca-certificates coreutils jq openssl unzip
COPY upc-updater.sh feed.sh /usr/local/bin/
RUN sed -i 's/\r$//' /usr/local/bin/upc-updater.sh /usr/local/bin/feed.sh && chmod 0755 /usr/local/bin/upc-updater.sh /usr/local/bin/feed.sh
ENTRYPOINT ["/usr/local/bin/upc-updater.sh"]
