#!/bin/bash
# Shows vitals in pounds and Fahrenheit (instead of kilograms and Celsius)
# on visits and patient charts.
#
#   sudo bash set-us-units.sh          # switch to pounds / Fahrenheit (safe to re-run)
#   sudo bash set-us-units.sh --metric # switch back to kilograms / Celsius
#   sudo bash set-us-units.sh --show   # only show what is set now
#
# Only the display and entry units change. Stored values are kept in
# kilograms and Celsius, so nothing already recorded is altered.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  local now
  now=$("${PSQL[@]}" -c "select coalesce(settings->'ambulatoryWorkspace'->>'measurementSystem', 'metric') from practices where id = '$PRACTICE'")
  if [ "$now" = "us_customary" ]; then echo "Units: pounds / Fahrenheit"; else echo "Units: kilograms / Celsius"; fi
}

case "${1:-}" in
  --show) show; exit 0 ;;
  --metric) UNITS=metric ;;
  "") UNITS=us_customary ;;
  *) echo "Unknown option: $1"; exit 1 ;;
esac

"${PSQL[@]}" -v practice="$PRACTICE" -v units="$UNITS" <<'SQL'
update practices
set settings = jsonb_set(
  coalesce(settings, '{}'::jsonb),
  '{ambulatoryWorkspace}',
  coalesce(settings->'ambulatoryWorkspace', '{}'::jsonb)
    || jsonb_build_object('measurementSystem', :'units'::text),
  true
)
where id = :'practice';
SQL
show
