#!/bin/sh
# UPC updater (1.5.113). Runs next to the portal, sees the install folder under /upc and talks to
# Docker through the socket. The portal only writes a request file into backend/data/updater;
# this script checks it, downloads the release from GitHub, verifies the SHA-256, keeps the
# current version for a rollback (the last 5), backs up the database, rebuilds and checks the
# health of the backend. A failed update returns to the version before by itself.
# 1.5.141 (updater 1.1.0): with UPC_UPDATE_FEED_URL set, the release comes from a signed update feed
# (latest.json with Ed25519 signature, a ZIP package) instead of GitHub, see feed.sh.
set -u

REPO="${UPC_UPDATE_REPO:-techbygiusi/UPC}"
KEEP="${UPC_UPDATE_KEEP:-5}"
ROOT=/upc
STATE="$ROOT/backend/data/updater"
STORE="$ROOT/.upc-update"
LOG="$STATE/update.log"
UPDATER_VERSION="1.1.1"
FEED_URL_CONF="${UPC_UPDATE_FEED_URL:-}"

mkdir -p "$STATE" "$STORE/versions" "$STORE/db"
# 1.5.141: public key of the signed feed. Kept where the portal cannot write; taken once from .env
# (UPC_UPDATE_FEED_KEY) or from backend/data/update-feed-public.pem.
FEED_KEY="$STORE/feed-public.pem"
if [ -n "$FEED_URL_CONF" ] && [ ! -s "$FEED_KEY" ]; then
  if [ -n "${UPC_UPDATE_FEED_KEY:-}" ]; then printf '%b\n' "$UPC_UPDATE_FEED_KEY" > "$FEED_KEY"
  elif [ -s "$ROOT/backend/data/update-feed-public.pem" ]; then cp "$ROOT/backend/data/update-feed-public.pem" "$FEED_KEY"; fi
fi
chmod 0777 "$STATE" 2>/dev/null || true   # the portal (user node) writes its request here

now() { date -u +%Y-%m-%dT%H:%M:%SZ; }
log() { echo "$(now) $*" | tee -a "$LOG"; }

SELF="$(hostname)"
HOSTDIR="$(docker inspect "$SELF" --format '{{range .Mounts}}{{if eq .Destination "/upc"}}{{.Source}}{{end}}{{end}}' 2>/dev/null)"
PROJECT="$(docker inspect "$SELF" --format '{{index .Config.Labels "com.docker.compose.project"}}' 2>/dev/null)"
IMAGE="$(docker inspect "$SELF" --format '{{.Config.Image}}' 2>/dev/null)"
[ -n "$HOSTDIR" ] || HOSTDIR="$ROOT"
[ -n "$PROJECT" ] || PROJECT="$(basename "$HOSTDIR")"
# Compose reads the files here but hands the host path to Docker: the host path must exist inside too.
if [ "$HOSTDIR" != "$ROOT" ] && [ ! -e "$HOSTDIR" ]; then mkdir -p "$(dirname "$HOSTDIR")" && ln -s "$ROOT" "$HOSTDIR"; fi

# An own docker-compose.override.yml (ports, names, extra settings) is used like "docker compose" does.
compose() {
  if [ -f "$ROOT/docker-compose.override.yml" ]; then
    docker compose -p "$PROJECT" --project-directory "$HOSTDIR" -f "$HOSTDIR/docker-compose.yml" -f "$HOSTDIR/docker-compose.override.yml" "$@"
  else
    docker compose -p "$PROJECT" --project-directory "$HOSTDIR" -f "$HOSTDIR/docker-compose.yml" "$@"
  fi
}
current_version() { sed -n 's/.*"version"[^"]*"\([^"]*\)".*/\1/p' "$ROOT/portal-release.json" 2>/dev/null | head -n 1; }

STATUS_STATE=idle; STATUS_ACTION=""; STATUS_TARGET=""; STATUS_MESSAGE=""; STATUS_STEP=""; STATUS_STARTED=""; STATUS_FINISHED=""
[ -f "$STORE/last.env" ] && . "$STORE/last.env"   # kept outside the folder the portal can write to

# 1.5.160: name, cores and RAM of this server as Docker sees them. In an LXC the portal itself only sees the
# whole Proxmox node, with this it finds its own LXC (tiles in Portal settings). Read again every few minutes.
HOST_NAME=""; HOST_CORES=0; HOST_MEMORY=0; HOST_AGE=0
read_host() {
  info="$(docker info --format '{{.NCPU}} {{.MemTotal}} {{.Name}}' 2>/dev/null)" || return 0
  cores="${info%% *}"; rest="${info#* }"; memory="${rest%% *}"
  case "$cores$memory" in ''|*[!0-9]*) return 0 ;; esac
  HOST_CORES="$cores"; HOST_MEMORY="$memory"; HOST_NAME="$(printf '%s' "${rest#* }" | tr -cd 'A-Za-z0-9._-')"
}

write_status() {
  versions="$(ls -t "$STORE/versions" 2>/dev/null | sed -n 's/^\(.*\)\.tar\.gz$/\1/p' | head -n "$KEEP" | while read -r v; do
    f="$STORE/versions/$v.tar.gz"; printf '{"version":"%s","savedAt":"%s","bytes":%s},' "$v" "$(date -u -r "$f" +%Y-%m-%dT%H:%M:%SZ)" "$(wc -c < "$f" | tr -d ' ')"; done | sed 's/,$//')"
  dbs="$(ls "$STORE/db" 2>/dev/null | wc -l | tr -d ' ')"
  esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr '\n\r\t' '   '; }
  tmp="$STATE/.status.json.tmp"
  printf '{"updaterVersion":"%s","heartbeat":"%s","current":"%s","state":"%s","action":"%s","target":"%s","step":"%s","message":"%s","startedAt":"%s","finishedAt":"%s","versions":[%s],"dbBackups":%s,"keep":%s,"repo":"%s","host":{"name":"%s","cores":%s,"memory":%s}}\n' \
    "$UPDATER_VERSION" "$(now)" "$(esc "$(current_version)")" "$STATUS_STATE" "$STATUS_ACTION" "$STATUS_TARGET" "$(esc "$STATUS_STEP")" "$(esc "$STATUS_MESSAGE")" "$STATUS_STARTED" "$STATUS_FINISHED" "$versions" "$dbs" "$KEEP" "$REPO" "$HOST_NAME" "$HOST_CORES" "$HOST_MEMORY" > "$tmp"
  chmod 0644 "$tmp"; mv -f "$tmp" "$STATE/status.json"
  printf 'STATUS_STATE=%s\nSTATUS_ACTION=%s\nSTATUS_TARGET=%s\nSTATUS_MESSAGE=%s\nSTATUS_STARTED=%s\nSTATUS_FINISHED=%s\n' \
    "$STATUS_STATE" "$STATUS_ACTION" "$STATUS_TARGET" "'$(printf '%s' "$STATUS_MESSAGE" | tr -d "'")'" "$STATUS_STARTED" "$STATUS_FINISHED" > "$STORE/last.env"
}
step() { STATUS_STEP="$1"; log "$1"; write_status; }

# Keeps the code of the running version (not the data, not .env) so the admin can return to it.
save_version() {
  v="$1"; [ -n "$v" ] || return 0
  step "Saving version $v for a rollback"
  tar czf "$STORE/versions/.tmp.tar.gz" -C "$ROOT" --exclude=./backend/data --exclude=./.upc-update --exclude=./.env \
    --exclude=./appstore-server/data --exclude='*/node_modules' --exclude=./frontend/build . || return 1
  mv -f "$STORE/versions/.tmp.tar.gz" "$STORE/versions/$v.tar.gz"
  ls -t "$STORE/versions"/*.tar.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
}

backup_db() {
  [ -f "$ROOT/backend/data/hosting.db" ] || return 0
  step "Backing up the database"
  sqlite3 "$ROOT/backend/data/hosting.db" ".backup '$STORE/db/$(date -u +%Y%m%d-%H%M%S)-$1.db'" || return 1
  ls -t "$STORE/db"/*.db 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
}

# Copies a version into the install folder. Data, .env and own override files stay untouched;
# inside the code folders, files the new version no longer has are removed.
apply_tree() {
  src="$1"
  step "Copying the files"
  for d in backend frontend updater; do
    [ -d "$src/$d" ] || continue
    rsync -a --delete --exclude=/data/ --exclude=node_modules/ --exclude=/build/ "$src/$d/" "$ROOT/$d/" || return 1
  done
  rsync -a --exclude=/backend/ --exclude=/frontend/ --exclude=/updater/ --exclude=/.env --exclude=/docker-compose.override.yml \
    --exclude=/.upc-update/ --exclude=/appstore-server/data/ "$src/" "$ROOT/" || return 1
}

build_and_check() {
  step "Building and starting UPC (this takes a few minutes)"
  services="$(compose config --services 2>>"$LOG" | grep -v '^updater$' | tr '\n' ' ')"
  [ -n "$services" ] || { log "docker compose config failed"; return 1; }
  # shellcheck disable=SC2086
  compose up -d --build $services >>"$LOG" 2>&1 || return 1
  step "Waiting for the backend"
  id="$(compose ps -q backend 2>/dev/null)"
  i=0
  while [ $i -lt 60 ]; do
    h="$(docker inspect "$id" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null)"
    [ "$h" = "healthy" ] && return 0
    sleep 5; i=$((i + 1))
  done
  log "The backend did not become healthy (last state: ${h:-unknown})"
  return 1
}

# The updater replaces itself last, from a short helper container, so this run can finish first.
refresh_self() {
  [ -n "$IMAGE" ] || return 0
  docker run -d --rm --name "${PROJECT}-updater-refresh" -v /var/run/docker.sock:/var/run/docker.sock -v "$HOSTDIR:$HOSTDIR" -w "$HOSTDIR" \
    --entrypoint sh "$IMAGE" -c "sleep 3; docker compose -p '$PROJECT' up -d --no-deps --build updater" >>"$LOG" 2>&1 || true
}

restore_previous() {
  prev="$1"; f="$STORE/versions/$prev.tar.gz"
  [ -f "$f" ] || return 1
  step "Returning to $prev"
  rm -rf /tmp/upc-back && mkdir -p /tmp/upc-back && tar xzf "$f" -C /tmp/upc-back || return 1
  apply_tree /tmp/upc-back && build_and_check
}

finish() {
  STATUS_STATE="$1"; STATUS_MESSAGE="$2"; STATUS_FINISHED="$(now)"; STATUS_STEP=""
  log "$1: $2"; write_status
}

# 1.5.141: download from the signed feed into /tmp/upc-dl/stage (ZIP with one folder)
fetch_feed() {
  target="$1"
  step "Checking the update feed"
  msg="$(sh /usr/local/bin/feed.sh "$FEED_URL_CONF" "$FEED_KEY" /tmp/upc-dl/feed 2>&1)" || { finish failed "${msg:-The update feed could not be checked.} Nothing was changed."; return 1; }
  fv="$(sed -n 's/^FEED_VERSION=//p' /tmp/upc-dl/feed/release.env)"
  fu="$(sed -n 's/^FEED_URL=//p' /tmp/upc-dl/feed/release.env)"
  fs="$(sed -n 's/^FEED_SHA256=//p' /tmp/upc-dl/feed/release.env)"
  [ "$fv" = "$target" ] || { finish failed "The update feed offers $fv, not $target. Nothing was changed."; return 1; }
  step "Downloading $target"
  curl -fsSL --retry 3 -o /tmp/upc-dl/package.zip "$fu" || { finish failed "The package $target could not be downloaded. Nothing was changed."; return 1; }
  have="$(sha256sum /tmp/upc-dl/package.zip | cut -d ' ' -f 1)"
  [ "$fs" = "$have" ] || { finish failed "The SHA-256 of the download does not match the update feed. Nothing was changed."; return 1; }
  step "Unpacking"
  unzip -q /tmp/upc-dl/package.zip -d /tmp/upc-dl/stage || { finish failed "The download could not be unpacked. Nothing was changed."; return 1; }
  return 0
}

run_update() {
  target="$1"; cur="$(current_version)"
  if [ -n "$FEED_URL_CONF" ]; then
    rm -rf /tmp/upc-dl && mkdir -p /tmp/upc-dl/stage
    fetch_feed "$target" || return
    src="$(find /tmp/upc-dl/stage -mindepth 1 -maxdepth 1 -type d ! -name __MACOSX | head -n 1)"
    install_stage "$target" "$cur" "$src"
    return
  fi
  base="https://github.com/$REPO/releases/download/v$target"
  rm -rf /tmp/upc-dl && mkdir -p /tmp/upc-dl/stage
  step "Downloading UPC $target"
  curl -fsSL --retry 3 -o /tmp/upc-dl/upc.tar.gz "$base/upc-$target.tar.gz" && curl -fsSL --retry 3 -o /tmp/upc-dl/upc.sha256 "$base/upc-$target.tar.gz.sha256" \
    || { finish failed "The release $target could not be downloaded from GitHub."; return; }
  want="$(cut -d ' ' -f 1 /tmp/upc-dl/upc.sha256 | tr 'A-F' 'a-f')"; have="$(sha256sum /tmp/upc-dl/upc.tar.gz | cut -d ' ' -f 1)"
  [ -n "$want" ] && [ "$want" = "$have" ] || { finish failed "The SHA-256 of the download does not match the release. Nothing was changed."; return; }
  step "Unpacking"
  tar xzf /tmp/upc-dl/upc.tar.gz -C /tmp/upc-dl/stage || { finish failed "The download could not be unpacked. Nothing was changed."; return; }
  src="/tmp/upc-dl/stage/upc-$target"; [ -d "$src" ] || src="$(find /tmp/upc-dl/stage -mindepth 1 -maxdepth 1 -type d | head -n 1)"
  install_stage "$target" "$cur" "$src"
}

# 1.5.141: shared by GitHub and feed: check the unpacked version, save, back up, install, check health
install_stage() {
  target="$1"; cur="$2"; src="$3"
  got="$(sed -n 's/.*"version"[^"]*"\([^"]*\)".*/\1/p' "$src/portal-release.json" 2>/dev/null | head -n 1)"
  [ -f "$src/docker-compose.yml" ] && [ "$got" = "$target" ] || { finish failed "The download is not version $target. Nothing was changed."; return; }
  save_version "$cur" || { finish failed "The current version could not be saved. Nothing was changed."; return; }
  backup_db "before-$target" || { finish failed "The database could not be backed up. Nothing was changed."; return; }
  if apply_tree "$src" && build_and_check; then
    rm -rf /tmp/upc-dl; finish done "Version $target is installed."; refresh_self; return
  fi
  if restore_previous "$cur"; then finish failed "Version $target did not start. The portal returned to $cur by itself. Details are in the update log.";
  else finish failed "UPC $target did not start and returning to $cur failed too. See the update log."; fi
}

run_rollback() {
  target="$1"; cur="$(current_version)"; f="$STORE/versions/$target.tar.gz"
  [ -f "$f" ] || { finish failed "Version $target is not kept on this server."; return; }
  [ "$target" != "$cur" ] || { finish failed "Version $target is already running."; return; }
  rm -rf /tmp/upc-back-target && mkdir -p /tmp/upc-back-target && tar xzf "$f" -C /tmp/upc-back-target || { finish failed "The saved version $target could not be unpacked."; return; }
  save_version "$cur" || { finish failed "The current version could not be saved. Nothing was changed."; return; }
  backup_db "before-rollback-$target" || { finish failed "The database could not be backed up. Nothing was changed."; return; }
  if apply_tree /tmp/upc-back-target && build_and_check; then finish done "UPC is back on $target."; refresh_self; return; fi
  if restore_previous "$cur"; then finish failed "UPC $target did not start. UPC returned to $cur by itself."; else finish failed "Returning to $target failed. See the update log."; fi
}

log "UPC updater $UPDATER_VERSION started (project $PROJECT, folder $HOSTDIR)"
[ "$STATUS_STATE" = "working" ] && { STATUS_STATE=failed; STATUS_MESSAGE="The updater was restarted during an update. Check UPC and the update log."; STATUS_FINISHED="$(now)"; }
read_host
write_status
while true; do
  if [ -f "$STATE/request.json" ]; then
    req="$(cat "$STATE/request.json")"; rm -f "$STATE/request.json"
    action="$(printf '%s' "$req" | sed -n 's/.*"action"[^"]*"\([a-z]*\)".*/\1/p')"
    version="$(printf '%s' "$req" | sed -n 's/.*"version"[^"]*"\([0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*\)".*/\1/p')"
    if [ -n "$version" ] && { [ "$action" = "update" ] || [ "$action" = "rollback" ]; }; then
      : > "$LOG"
      STATUS_STATE=working; STATUS_ACTION="$action"; STATUS_TARGET="$version"; STATUS_MESSAGE=""; STATUS_STARTED="$(now)"; STATUS_FINISHED=""
      log "Request: $action $version (running $(current_version))"
      if [ "$action" = "update" ]; then run_update "$version"; else run_rollback "$version"; fi
    else
      log "Ignored an invalid request"
    fi
  fi
  HOST_AGE=$((HOST_AGE + 1)); [ "$HOST_AGE" -ge 60 ] && { HOST_AGE=0; read_host; }
  write_status
  sleep 3
done
