#!/bin/sh
# Runs before nginx starts (official image's /docker-entrypoint.d): creates the
# data folders for PUID/PGID, runs the nginx workers as that user (they read
# the files the Python services write) and renders the site config.
set -eu

PUID=${PUID:-1000}
PGID=${PGID:-1000}

group=$(awk -F: -v id="$PGID" '$3 == id { print $1; exit }' /etc/group)
if [ -z "$group" ]; then
  addgroup -g "$PGID" ebook
  group=ebook
fi
user=$(awk -F: -v id="$PUID" '$3 == id { print $1; exit }' /etc/passwd)
if [ -z "$user" ]; then
  adduser -D -H -u "$PUID" -G "$group" -s /sbin/nologin ebook
  user=ebook
fi
sed -i "s/^user .*;/user $user $group;/" /etc/nginx/nginx.conf
chown -R "$PUID:$PGID" /var/cache/nginx

# The services run as PUID and can't create these in a root-owned /data. Not recursive, and
# -h: PUID's services can write here, so a symlink must not hand them its target. /data/vn: with
# VN_PATH unset, Docker made it as root for the /vn mount, and the import service adds games there.
for dir in /data /data/sync /data/vn /data/accounts /data/state \
  /data/state/account /data/state/catalog /data/state/import /data/state/difficulty \
  /data/state/update /data/state/engine /data/state/mokuro \
  /data/state/api /data/state/api/text; do
  mkdir -p "$dir"
  chown -h "$PUID:$PGID" "$dir"
done

# The secret nginx sends the services, so they answer nobody else (their ports are
# reachable from the host and the other containers). Readable by them, not by others.
token=/data/state/internal-token
# PUID's services can write /data/state: a link here would turn the root steps below on its target.
if [ -L "$token" ]; then
  echo "$token is a symlink: refusing to start" >&2
  exit 1
fi
if [ ! -s "$token" ]; then
  (umask 077 && head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$token")
fi
chown -h "$PUID:$PGID" "$token"
chmod 600 "$token"

mkdir -p /etc/nginx/ebook-reader.d
{
  # The container's DNS, for the service names and Jiten/Audiobookshelf hosts: Docker's 127.0.0.11 on its
  # networks, the host's nameserver under network_mode: host (nothing listens on 127.0.0.11 there).
  # A link-local IPv6 with a zone id (fe80::1%eth0) is skipped: nginx refuses it.
  dns=$(awk '/^nameserver/ && $2 !~ /%/ { print $2; exit }' /etc/resolv.conf 2>/dev/null || true)
  case "$dns" in
    '') dns=127.0.0.11 ;;
    *:*) dns="[$dns]" ;;
  esac
  echo "resolver $dns valid=10s ipv6=off;"
  if [ -n "${REAL_IP_FROM:-}" ]; then
    for network in $REAL_IP_FROM; do echo "set_real_ip_from $network;"; done
    echo 'real_ip_header X-Forwarded-For;'
    echo 'real_ip_recursive on;'
  fi
} > /etc/nginx/ebook-reader.d/docker.conf

case " ${TRUSTED_NETWORKS:-} " in
  *" 172."*)
    [ -n "${REAL_IP_FROM:-}" ] ||
      echo "WARNING: TRUSTED_NETWORKS includes 172.x (Docker's network) without REAL_IP_FROM: visitors through a reverse proxy on this host count as trusted." >&2 ;;
esac

# An engine installed from the admin panel is served ahead of the built-in one; drop it
# once the app ships the same or a newer release, so it never holds a newer one back.
engine=/data/state/engine
installed=$(cat "$engine/conscripter-version.txt" 2>/dev/null || true)
built_in=$(cat /srv/www/vn/conscripter-version.txt 2>/dev/null || true)
if [ -n "$installed" ] && [ -n "$built_in" ] &&
  [ "$(printf '%s\n%s\n' "$installed" "$built_in" | sort -V | tail -n 1)" = "$built_in" ]; then
  rm -f "$engine/conscripter-version.txt" "$engine/conscripter.js" "$engine/conscripter.wasm"
fi

rm -f /etc/nginx/conf.d/default.conf
/opt/ebook-reader/render-nginx.sh > /etc/nginx/conf.d/ebook-reader.conf
