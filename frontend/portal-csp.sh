#!/bin/sh
# 1.4.197: applies PORTAL_CSP (enforce | report | off) to the nginx configuration.
# Runs from /docker-entrypoint.d/ before nginx starts. Unknown values mean "enforce",
# so a typo can never leave nginx with a broken configuration.
set -eu
CONF=/etc/nginx/conf.d/default.conf
case "$(printf '%s' "${PORTAL_CSP:-enforce}" | tr 'A-Z' 'a-z')" in
  off|false|0|no|disabled) HEADER="X-Portal-CSP-Disabled" ;;
  report|report-only|reportonly) HEADER="Content-Security-Policy-Report-Only" ;;
  *) HEADER="Content-Security-Policy" ;;
esac
[ -f "$CONF" ] || exit 0
sed -i -E "s/add_header (Content-Security-Policy-Report-Only|Content-Security-Policy|X-Portal-CSP-Disabled) \\\$portal_csp/add_header ${HEADER} \$portal_csp/" "$CONF"
echo "portal-csp: ${HEADER}"
