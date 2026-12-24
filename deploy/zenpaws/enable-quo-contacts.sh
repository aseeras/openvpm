#!/bin/bash
# Copies the practice's clients into its Quo workspace as contacts once a day,
# so the Quo call flow can tell a returning client (a saved contact) from a
# new caller and greet them differently.
#
#   sudo bash enable-quo-contacts.sh          # turn on and copy clients now
#   sudo bash enable-quo-contacts.sh --off    # stop copying (contacts already in Quo stay)
#   sudo bash enable-quo-contacts.sh --show   # only show whether it is on
#
# Needs Quo set up first (enable-quo.sh). Each client with a phone number gets
# one Quo contact named after them, with their pets' names in the Company
# field. Clients removed in the app, clients with no phone, and phone callers
# still waiting for review are taken out of Quo on the next run. Contacts made
# by hand in Quo are never changed.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  echo "Copy clients to Quo: $("${PSQL[@]}" -c "select case when (settings->'quoContacts'->>'enabled') = 'true' then 'on (daily)' else 'off' end from practices where id = '$PRACTICE'")"
}

set_enabled() {
  "${PSQL[@]}" -v practice="$PRACTICE" -v on="$1" <<'SQL'
update practices
set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{quoContacts}',
      coalesce(settings->'quoContacts', '{}'::jsonb) || jsonb_build_object('enabled', (:'on')::boolean)),
    updated_at = now()
where id = :'practice';
SQL
}

case "${1:-}" in
  --show) show; exit 0 ;;
  --off) set_enabled false; echo "DONE. Clients are no longer copied to Quo."; show; exit 0 ;;
  "") ;;
  *) echo "unknown option: $1"; exit 2 ;;
esac

grep -q '^QUO_API_KEY=.' /etc/openvpm.env || { echo "Quo is not set up on this server (run enable-quo.sh first). Nothing was changed."; exit 1; }

set_enabled true
bash "$(dirname "$0")/cron.sh"
echo "Copying clients to Quo now..."
/usr/local/bin/zenpaws-cron quo-contacts
echo "DONE."
show
