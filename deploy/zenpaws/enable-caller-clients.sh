#!/bin/bash
# Turns on "new callers become clients": when Quo's AI phone agent (or a Quo
# call summary) has a new caller's name, the app adds them as a client marked
# "Needs review", adds their pet, links the call in the Inbox and emails the
# inbox alert address. A caller's yes/no to "may we text you?" is recorded as
# SMS consent on their client record.
#
#   sudo bash enable-caller-clients.sh         # turn on (safe to re-run)
#   sudo bash enable-caller-clients.sh --off   # turn off again
#
# Needs Quo connected (enable-quo.sh) and the code from `sudo zenpaws-update`.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

ENABLED=true
[ "${1:-}" = "--off" ] && ENABLED=false

"${PSQL[@]}" -v practice="$PRACTICE" -v enabled="$ENABLED" <<'SQL'
update practices
set settings = coalesce(settings, '{}'::jsonb)
  || jsonb_build_object('callerClients', jsonb_build_object('enabled', :'enabled'::boolean)),
  updated_at = now()
where id = :'practice';
SQL

if [ "$ENABLED" = false ]; then
  echo "New callers are no longer added as clients. Calls still show in the Inbox."
  exit 0
fi

ALERT=$("${PSQL[@]}" -c "select coalesce(settings->>'inboxAlertEmail', '') from practices where id = '$PRACTICE'")
QUO=$("${PSQL[@]}" -c "select count(*) from location_messaging where practice_id = '$PRACTICE' and provider = 'quo' and deleted_at is null")
echo "NEW CALLERS BECOME CLIENTS: ON"
[ "$QUO" -gt 0 ] || echo "Warning: Quo is not connected yet. Run enable-quo.sh first."
if [ -n "$ALERT" ]; then
  echo "New-client emails go to: $ALERT (change in Settings > Practice > Inbox alert email)."
else
  echo "No inbox alert email is set, so no email is sent. Set one in Settings > Practice."
fi
echo "Turn off any time: sudo bash $0 --off"
