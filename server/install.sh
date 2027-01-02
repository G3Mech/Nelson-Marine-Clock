#!/usr/bin/env bash
# Installs or updates the Databasin database on nmb-server, in ~/databasin.
# Safe to run again: it keeps the database, the photos and the settings.
set -euo pipefail
DIR="${DATABASIN_DIR:-$HOME/databasin}"
SOURCE="${DATABASIN_SOURCE:-https://codeload.github.com/G3Mech/nelson-marine-clock/tar.gz/refs/heads/main}"
SHEET_URL="${SHEET_URL:-https://script.google.com/macros/s/AKfycbyPOyqiEvgv_qH8ivtO-MU44PO-txgXUDK_gip24RwoJiFt-IIPXc5jrOHyT0bttHRFEw/exec}"
fail() { echo; echo "Stopped: $1"; exit 1; }

command -v docker >/dev/null || fail "Docker is not installed on this computer."
DOCKER=docker
docker info >/dev/null 2>&1 || { DOCKER="sudo docker"; $DOCKER info >/dev/null || fail "Docker is not running."; }
$DOCKER compose version >/dev/null 2>&1 || fail "Docker Compose is missing."

echo "Getting the files..."
mkdir -p "$DIR"; chmod 700 "$DIR"
NEW="$(mktemp -d)"; trap 'rm -rf "$NEW"' EXIT
curl -fsSL "$SOURCE" | tar -xz -C "$NEW" --strip-components=2 --wildcards '*/server/*' || fail "Could not download the files."
[ -f "$NEW/compose.yaml" ] || fail "The download is missing files."
rm -rf "$DIR/src"; cp -r "$NEW/." "$DIR/"; cd "$DIR"

if [ ! -f .env ]; then
  echo
  echo "Paste the server key from the Google script, then press Enter. It stays hidden."
  read -rs KEY </dev/tty
  KEY="$(printf %s "$KEY" | tr -d '[:space:]')"
  [[ "$KEY" =~ ^[0-9a-f]{64}$ ]] || fail "That is not the whole key. It is 64 letters and numbers. Run this again."
  ( umask 077; printf 'SERVER_KEY=%s\nSHEET_URL=%s\nDB_PASSWORD=%s\n' "$KEY" "$SHEET_URL" "$(od -An -tx1 -N24 /dev/urandom | tr -d ' \n')" > .env )
fi
cat > databasin <<END
#!/usr/bin/env bash
# databasin status | check | reload | logs
cd "$DIR"
if [ "\${1:-status}" = logs ]; then exec $DOCKER compose logs --tail 60 app; fi
exec $DOCKER compose exec -T app node src/main.js "\${1:-status}"
END
chmod +x databasin

echo "Starting. The first time takes a few minutes..."
$DOCKER compose --progress quiet up -d --build || fail "It did not start."
echo "Loading the Sheet and comparing. This takes a minute or two..."
if ./databasin check; then
  echo; ./databasin status; echo; echo "Done. It now follows the Sheet on its own and compares every night."
else
  fail "The first comparison did not work. To see why: ~/databasin/databasin logs"
fi
