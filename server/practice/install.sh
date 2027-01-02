#!/usr/bin/env bash
# Installs or updates the practice copy of Inlet on nmb-server, in ~/inlet-practice.
# The live app, the Google Sheet and the Databasin records are not changed. The records are only read, once, to make the copy.
# Safe to run again: it keeps the practice work, the passcodes and the phones that are signed in.
set -euo pipefail
# All of it is read before any of it runs. Piped in from curl, a Docker command would otherwise swallow the rest of this file.
main() {
DIR="${PRACTICE_DIR:-$HOME/inlet-practice}"; REAL="${DATABASIN_DIR:-$HOME/databasin}"; CADDY="${CADDY_DIR:-$HOME/caddy}/Caddyfile"
SOURCE="${DATABASIN_SOURCE:-https://codeload.github.com/G3Mech/nelson-marine-clock/tar.gz/refs/heads/main}"; SITE=inlet.nelsonmarinebasin.com
fail() { echo; echo "Stopped: $1"; exit 1; }
command -v docker >/dev/null || fail "Docker is not installed on this computer."
DOCKER=docker
docker info >/dev/null 2>&1 || { DOCKER="sudo docker"; $DOCKER info >/dev/null || fail "Docker is not running."; }
[ -f "$REAL/compose.yaml" ] || fail "The Databasin database is not installed here ($REAL)."

echo "Getting the files..."
mkdir -p "$DIR"; chmod 700 "$DIR"
NEW="$(mktemp -d)"; trap 'rm -rf "$NEW"' EXIT
curl -fsSL "$SOURCE" | tar -xz -C "$NEW" --strip-components=1 || fail "Could not download the files."
[ -f "$NEW/server/practice/compose.yaml" ] || fail "The download is missing files."
rm -rf "$DIR/app"; cp -r "$NEW" "$DIR/app"; chmod 755 "$DIR/app"; cp "$NEW/server/practice/compose.yaml" "$DIR/compose.yaml"; cd "$DIR"
[ -f .env ] || ( umask 077; printf 'DB_PASSWORD=%s\n' "$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')" > .env )
sed -e "s|@DIR@|$DIR|; s|@REAL@|$REAL|; s|@DOCKER@|$DOCKER|" app/server/practice/practice.sh > practice; chmod +x practice

echo "Building. The first time takes a few minutes..."
$DOCKER compose --progress quiet build || fail "It did not build."
$DOCKER compose --progress quiet up -d --wait db || fail "The practice database did not start."
if [ -z "$($DOCKER compose exec -T db psql -U practice -d practice -Atc "select to_regclass('public.device')")" ]; then ./practice copy || fail "Could not copy the records. The real ones were not changed."; fi
$DOCKER compose --progress quiet up -d || fail "It did not start."
for i in $(seq 30); do curl -fsS "http://127.0.0.1:$(sed -n 's/^PORT=//p' .env | grep . || echo 8090)/healthy" >/dev/null 2>&1 && break; [ "$i" = 30 ] && { $DOCKER compose logs --tail 20 app; fail "It started but does not answer."; }; sleep 2; done

if grep -q 'respond "Inlet will live here."' "$CADDY" 2>/dev/null; then
  echo "Turning on https://$SITE ..."
  cp "$CADDY" "$CADDY.before-practice"
  # Written into the same file, because Caddy's container is holding on to that exact one.
  sed 's|respond "Inlet will live here."|reverse_proxy 127.0.0.1:8090|' "$CADDY.before-practice" > "$NEW/Caddyfile"; cat "$NEW/Caddyfile" > "$CADDY"
  if ! { $DOCKER exec nmb-caddy caddy validate --config /etc/caddy/Caddyfile && $DOCKER exec nmb-caddy caddy reload --config /etc/caddy/Caddyfile; } >"$NEW/caddy.log" 2>&1; then
    cat "$CADDY.before-practice" > "$CADDY"; tail -5 "$NEW/caddy.log"; fail "Caddy did not accept the change, so it was put back."
  fi
fi
WEB="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 --resolve "$SITE:443:127.0.0.1" "https://$SITE/healthy" || true)"
echo; ./practice status; echo
for role in crew office; do
  if [ "$($DOCKER compose exec -T app node src/web.js passcode $role missing </dev/null)" = yes ]; then ./practice passcode $role; fi
done
echo
if [ "$WEB" = 200 ]; then echo "Done. On the yard Wi-Fi, open https://$SITE and type the crew passcode once. The Office page is https://$SITE/admin.html"
else echo "The practice copy is running, but https://$SITE answered '$WEB'. Send this whole screen to Claude."; fi
echo "To use a different passcode here: ~/inlet-practice/practice passcode crew   (or office)"
}
main </dev/null
