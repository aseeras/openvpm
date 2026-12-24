#!/bin/bash
# Pauses appointment requests with a message, for example before opening day.
# The public request page is unpublished and shows the message instead of the
# form, and signed-in portal clients can't send requests until it's turned
# back on. The phone number and everything else stay as they are.
#
#   sudo bash pause-public-booking.sh                  # default launch message
#   sudo bash pause-public-booking.sh "Your message"   # your own message
#   sudo bash pause-public-booking.sh --show           # show the current state
#
# To reopen requests: sudo bash enable-public-booking.sh (publishing the page
# ends the pause). The message can also be edited in Settings > Booking.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

if [ "${1:-}" = "--show" ]; then
  "${PSQL[@]}" -v practice="$PRACTICE" <<'SQL'
select 'published: ' || published || E'\nmessage: ' || coalesce(nullif(config->>'pausedMessage', ''), '(none)')
from booking_pages where practice_id = :'practice' and deleted_at is null limit 1;
SQL
  exit 0
fi

MESSAGE="${1:-ZenPaws is launching in February 2027. Visit requests open when we launch. Until then, please call or email us with any questions.}"
[ ${#MESSAGE} -le 500 ] || { echo "The message must be 500 characters or fewer. Nothing was changed."; exit 1; }

PAGE=$("${PSQL[@]}" -c "select id from booking_pages where practice_id = '$PRACTICE' and deleted_at is null limit 1")
[ -n "$PAGE" ] || { echo "There is no request page yet. Run enable-public-booking.sh first. Nothing was changed."; exit 1; }

"${PSQL[@]}" -v page="$PAGE" -v message="$MESSAGE" <<'SQL'
update booking_pages
set published = false,
    config = coalesce(config, '{}'::jsonb) || jsonb_build_object('pausedMessage', :'message'),
    updated_at = now()
where id = :'page';
SQL
echo "Appointment requests are paused. Visitors to the request page and portal clients now see:"
echo "  $MESSAGE"
echo "To reopen: sudo bash $(dirname "$0")/enable-public-booking.sh"
