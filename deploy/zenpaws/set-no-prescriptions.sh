#!/bin/bash
# Chooses what the practice may prescribe.
#
#   sudo bash set-no-prescriptions.sh          # no prescriptions: skip the question at closeout (safe to re-run)
#   sudo bash set-no-prescriptions.sh --herbal # herbal formulas and supplements only; drug names are refused
#   sudo bash set-no-prescriptions.sh --ask    # all prescriptions, ask the question again
#   sudo bash set-no-prescriptions.sh --show   # only show what is set now
#
# With no prescriptions, closeout records "No prescription needed"
# automatically (unless a prescription is linked to that visit). Herbal-only
# brings back the Prescribe button for herbal formulas, and closeout only asks
# about prescriptions when an herbal formula was prescribed at that visit.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  local rx herbal
  rx=$("${PSQL[@]}" -c "select coalesce(settings->'ambulatoryWorkspace'->>'prescribesMedications', 'true') from practices where id = '$PRACTICE'")
  herbal=$("${PSQL[@]}" -c "select coalesce(settings->'ambulatoryWorkspace'->>'herbalPrescriptionsOnly', 'false') from practices where id = '$PRACTICE'")
  if [ "$rx" = "false" ]; then echo "Prescriptions: off (no prescriptions)"
  elif [ "$herbal" = "true" ]; then echo "Prescriptions: herbal formulas and supplements only"
  else echo "Prescriptions: on (all)"; fi
}

case "${1:-}" in
  --show) show; exit 0 ;;
  --ask) RX=true; HERBAL=false ;;
  --herbal) RX=true; HERBAL=true ;;
  "") RX=false; HERBAL=false ;;
  *) echo "Unknown option: $1"; exit 1 ;;
esac

"${PSQL[@]}" -v practice="$PRACTICE" -v rx="$RX" -v herbal="$HERBAL" <<'SQL'
update practices
set settings = jsonb_set(
  coalesce(settings, '{}'::jsonb),
  '{ambulatoryWorkspace}',
  coalesce(settings->'ambulatoryWorkspace', '{}'::jsonb)
    || jsonb_build_object(
      'prescribesMedications', (:'rx')::boolean,
      'herbalPrescriptionsOnly', (:'herbal')::boolean
    ),
  true
)
where id = :'practice';
SQL
show
