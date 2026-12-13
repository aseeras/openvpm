#!/bin/bash
# Skips the "Prescriptions" question when finishing a visit, for a practice
# that never prescribes. Closeout then records "No prescription needed"
# automatically (unless a prescription is linked to that visit).
#
#   sudo bash set-no-prescriptions.sh          # turn the question off (safe to re-run)
#   sudo bash set-no-prescriptions.sh --ask    # ask the question again
#   sudo bash set-no-prescriptions.sh --show   # only show what is set now
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  local now
  now=$("${PSQL[@]}" -c "select coalesce(settings->'ambulatoryWorkspace'->>'prescribesMedications', 'true') from practices where id = '$PRACTICE'")
  if [ "$now" = "false" ]; then echo "Prescription question: off (no prescriptions)"; else echo "Prescription question: on"; fi
}

case "${1:-}" in
  --show) show; exit 0 ;;
  --ask) VALUE=true ;;
  "") VALUE=false ;;
  *) echo "Unknown option: $1"; exit 1 ;;
esac

"${PSQL[@]}" -v practice="$PRACTICE" -v value="$VALUE" <<'SQL'
update practices
set settings = jsonb_set(
  coalesce(settings, '{}'::jsonb),
  '{ambulatoryWorkspace}',
  coalesce(settings->'ambulatoryWorkspace', '{}'::jsonb)
    || jsonb_build_object('prescribesMedications', (:'value')::boolean),
  true
)
where id = :'practice';
SQL
show
