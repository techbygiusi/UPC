#!/bin/sh
# 1.5.141: signed update feed (instead of GitHub), used by upc-updater.sh when UPC_UPDATE_FEED_URL is set.
#   feed.sh <feed-url> <public-key.pem> <out-dir>
# Loads latest.json, checks the Ed25519 signature over the canonical JSON of "release" (keys sorted,
# no spaces, values like JSON.stringify) before any field is used, and requires the package on the
# same origin as the feed. On success it writes <out-dir>/release.env (FEED_VERSION, FEED_URL, FEED_SHA256)
# and exits 0. Any other exit code: nothing may be installed.
set -u
url="$1"; key="$2"; out="$3"
mkdir -p "$out"
fail() { echo "$*" >&2; exit 1; }
case "$url" in
  https://*) ;;
  http://127.0.0.1*|http://localhost*) ;;   # lab only
  *) fail "The update feed must use HTTPS." ;;
esac
[ -s "$key" ] || fail "The public key of the update feed is missing."
curl -fsSL --max-redirs 0 --max-filesize 262144 --retry 3 -o "$out/latest.json" "$url" || fail "The update feed could not be loaded."
jq -e '.release and .signature' "$out/latest.json" >/dev/null 2>&1 || fail "The update feed has no signed release."
jq -cjS '.release' "$out/latest.json" > "$out/release.canonical" || fail "The update feed could not be read."
jq -rj '.signature' "$out/latest.json" | base64 -d > "$out/release.sig" 2>/dev/null || fail "The signature of the update feed could not be read."
openssl pkeyutl -verify -pubin -inkey "$key" -rawin -in "$out/release.canonical" -sigfile "$out/release.sig" >/dev/null 2>&1 \
  || fail "The signature of the update feed is not valid."
version="$(jq -r '.release.version // ""' "$out/latest.json")"
pkg="$(jq -r '.release.url // ""' "$out/latest.json")"
sha="$(jq -r '.release.sha256 // ""' "$out/latest.json" | tr 'A-F' 'a-f')"
echo "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail "The update feed names no valid version."
echo "$sha" | grep -Eq '^[a-f0-9]{64}$' || fail "The update feed has no SHA-256 for the package."
printf '%s' "$pkg" | grep -Eq '^https?://[A-Za-z0-9._~:/?#@!$&()*+,;=%-]+$' || fail "The package address in the update feed is invalid."
origin() { printf '%s' "$1" | sed -n 's#^\(https\{0,1\}://[^/]*\).*#\1#p'; }
[ -n "$(origin "$pkg")" ] && [ "$(origin "$pkg")" = "$(origin "$url")" ] || fail "The package of the update feed is not on the update server."
printf 'FEED_VERSION=%s\nFEED_URL=%s\nFEED_SHA256=%s\n' "$version" "$pkg" "$sha" > "$out/release.env"
