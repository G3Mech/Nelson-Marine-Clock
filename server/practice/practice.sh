#!/usr/bin/env bash
# practice status | passcode crew | passcode office | fresh | stop | start | logs
set -euo pipefail
DIR="@DIR@"; REAL="@REAL@"; DOCKER="@DOCKER@"
cd "$DIR"
sql() { $DOCKER compose exec -T db psql -q -U practice -d practice -v ON_ERROR_STOP=1 "$@"; }
# A new copy of today's records. Customers' phone numbers, emails and addresses are never copied.
copy() {
  local tmp; tmp="$(mktemp -d)"; chmod 700 "$tmp"; trap 'rm -rf "'"$tmp"'"' EXIT
  echo "Copying today's boats and jobs from the real records (they are only read)..."
  ( cd "$REAL" && $DOCKER compose exec -T db pg_dump -U databasin -d databasin --no-owner --no-privileges --exclude-table-data=customer_contact --exclude-table-data=labor_cost --exclude-table-data=paid_hours --exclude-table-data=check_run --exclude-table-data=sync_problem ) > "$tmp/real.sql"
  tail -5 "$tmp/real.sql" | grep -q 'database dump complete' || { echo "The copy was cut short. Nothing was changed."; return 1; }
  $DOCKER compose --progress quiet stop app 2>/dev/null || true
  # Phones that are signed in, and the passcodes, stay.
  if [ -n "$(sql -Atc "select to_regclass('public.device')")" ]; then $DOCKER compose exec -T db pg_dump -U practice -d practice --no-owner -t public.passcode -t public.device > "$tmp/keys.sql"; fi
  sql -c 'set client_min_messages = warning; drop schema public cascade; create schema public;'
  sql -1 -o /dev/null < "$tmp/real.sql"
  if [ -s "$tmp/keys.sql" ]; then sql -o /dev/null < "$tmp/keys.sql"; fi
  $DOCKER compose --progress quiet run --rm -T app node src/web.js prepare
}
# Asks for the passcode to use. It is typed on this computer only, and kept scrambled. This never changes the live app's passcodes.
passcode() {
  local one two
  while :; do
    read -rsp "Type the $1 passcode you use now (it won't show; or just press Enter to have one made): " one </dev/tty; echo
    if [ -n "$one" ]; then read -rsp "Type it again: " two </dev/tty; echo; [ "$one" = "$two" ] || { echo "Those didn't match."; continue; }; fi
    printf '%s' "$one" | $DOCKER compose exec -T app node src/web.js passcode "$1" && return
  done
}
case "${1:-status}" in
  status) exec $DOCKER compose exec -T app node src/web.js status;;
  passcode) passcode "${2:-crew}";;
  copy) copy;;
  fresh) read -rp "This throws away all the practice work and copies today's records again. Type yes: " ok </dev/tty; [ "$ok" = yes ] || exit 1; copy; $DOCKER compose --progress quiet up -d; echo "Done.";;
  stop) $DOCKER compose stop;;
  start) $DOCKER compose up -d;;
  logs) $DOCKER compose logs --tail 60 app;;
  *) echo "Use: practice status | passcode crew | passcode office | fresh | stop | start | logs";;
esac
