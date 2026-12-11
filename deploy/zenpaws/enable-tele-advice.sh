#!/bin/bash
# Turns on Nationwide Advice (education-only video sessions for pet owners
# in any state) and Florida video-first visits.
#
#   sudo bash enable-tele-advice.sh             # turn on (safe to re-run;
#                                               # keeps the pay-first choice)
#   sudo bash enable-tele-advice.sh --prepay    # also require the session's
#                                               # invoice to be paid before the
#                                               # owner can enter the video room
#   sudo bash enable-tele-advice.sh --no-prepay # let owners join before paying
#   sudo bash enable-tele-advice.sh --show      # only show what is set now
#   sudo bash enable-tele-advice.sh --off       # turn both off again
#
# What it changes:
#   - Licensure: veterinarians licensed in Florida; Florida is a video-first
#     state, so a pet whose owner's address is in Florida can have a video
#     visit without an in-person visit first (the owner confirms the pet is
#     in Florida for the call). Pets of owners in other states still need an
#     in-person visit for any pet-specific care.
#   - Adds two education-only visit types (30 and 60 min) if missing, puts
#     them on the public request page, and marks them as education-only
#     sessions. Owners anywhere in the U.S. can request them; the form asks
#     their state and requires them to agree to the education-only terms.
#   - Adds the two sessions to the price list ($95 and $175) if missing.
#   - Owners see the service as "Nationwide Advice". Visit types and price
#     list entries made by an earlier run ("Holistic tele-advice, ...") are
#     renamed in place, keeping their prices and history.
# Nothing is deleted. Prices and names can be changed later in the staff app.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
APP="https://${ZENPAWS_DOMAIN:-app.zenpawsdvm.com}"
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  echo "Video and Nationwide Advice settings:"
  "${PSQL[@]}" -c "select '  name owners see: ' || coalesce(settings->'telehealth'->'teleAdvice'->>'label', 'Tele-advice') || E'\n  licensed states: ' || coalesce(settings->'telehealth'->>'licensedStates', '(none)') || E'\n  video-first states: ' || coalesce(settings->'telehealth'->>'videoFirstStates', '(none)') || E'\n  pay before the call: ' || coalesce(settings->'telehealth'->'teleAdvice'->>'requirePaidInvoice', 'false') from practices where id = '$PRACTICE'"
  echo "Nationwide Advice visit types:"
  "${PSQL[@]}" -c "select '  - ' || t.name || ' (' || t.duration_minutes || ' min)' from practices p cross join lateral jsonb_array_elements_text(coalesce(p.settings->'telehealth'->'teleAdvice'->'typeIds', '[]'::jsonb)) as picked(id) join appointment_types t on t.id::text = picked.id and t.deleted_at is null where p.id = '$PRACTICE'"
  local slug
  slug=$("${PSQL[@]}" -c "select slug from booking_pages where practice_id = '$PRACTICE' and deleted_at is null limit 1")
  [ -n "$slug" ] && echo "Request link for the website: $APP/book/$slug?service=tele-advice"
}

case "${1:-}" in
  --show) show; exit 0 ;;
  --off)
    "${PSQL[@]}" -v practice="$PRACTICE" <<'SQL'
begin;
update booking_pages b
set config = b.config || jsonb_build_object('bookableTypeIds', coalesce((
      select jsonb_agg(id) from jsonb_array_elements_text(coalesce(b.config->'bookableTypeIds', '[]'::jsonb)) as picked(id)
      where picked.id not in (
        select jsonb_array_elements_text(coalesce(p.settings->'telehealth'->'teleAdvice'->'typeIds', '[]'::jsonb))
        from practices p where p.id = :'practice')
    ), '[]'::jsonb)),
    updated_at = now()
where b.practice_id = :'practice' and b.deleted_at is null;
update practices
set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{telehealth}',
      (coalesce(settings->'telehealth', '{}'::jsonb) - 'licensedStates' - 'videoFirstStates' - 'teleAdvice')),
    updated_at = now()
where id = :'practice';
commit;
SQL
    echo "Nationwide Advice and Florida video-first are off. Video visits are again only for pets seen in person."
    exit 0 ;;
  --prepay|--no-prepay|"") ;;
  *) echo "Unknown option: $1"; exit 1 ;;
esac
# With no option, keep whatever pay-first choice is set now (off if none).
case "${1:-}" in
  --prepay) PREPAY=true ;;
  --no-prepay) PREPAY=false ;;
  *) PREPAY=$("${PSQL[@]}" -c "select coalesce((settings->'telehealth'->'teleAdvice'->>'requirePaidInvoice')::boolean, false) from practices where id = '$PRACTICE'") ;;
esac
[ "$PREPAY" = t ] && PREPAY=true
[ "$PREPAY" = f ] && PREPAY=false

HAS_PAGE=$("${PSQL[@]}" -c "select count(*) from booking_pages where practice_id = '$PRACTICE' and deleted_at is null")
[ "$HAS_PAGE" -gt 0 ] || { echo "There is no request page yet. Run enable-public-booking.sh first. Nothing was changed."; exit 1; }

"${PSQL[@]}" -v practice="$PRACTICE" -v prepay="$PREPAY" <<'SQL'
begin;

create temporary table wanted_types (name text, old_name text, minutes int, color text, price numeric, sort int) on commit drop;
insert into wanted_types values
  ('Nationwide Advice, 30 min (education only)', 'Holistic tele-advice, 30 min (education only)', 30, '#0891B2',  95, 1),
  ('Nationwide Advice, 60 min (education only)', 'Holistic tele-advice, 60 min (education only)', 60, '#0E7490', 175, 2);

-- Rename what an earlier run made, unless the new name is already taken.
update appointment_types t
set name = w.name, updated_at = now()
from wanted_types w
where t.practice_id = :'practice' and t.deleted_at is null
  and lower(t.name) = lower(w.old_name)
  and not exists (
    select 1 from appointment_types n
    where n.practice_id = :'practice' and n.deleted_at is null
      and lower(n.name) = lower(w.name));
update products p
set name = w.name, updated_at = now()
from wanted_types w
where p.practice_id = :'practice' and p.deleted_at is null
  and lower(p.name) = lower(w.old_name)
  and not exists (
    select 1 from products n
    where n.practice_id = :'practice' and n.deleted_at is null
      and lower(n.name) = lower(w.name));

insert into appointment_types (practice_id, name, duration_minutes, color, requires_doctor)
select :'practice', w.name, w.minutes, w.color, 1
from wanted_types w
where not exists (
  select 1 from appointment_types t
  where t.practice_id = :'practice' and t.deleted_at is null
    and lower(t.name) = lower(w.name)
);

create temporary table tele_types on commit drop as
select w.sort, t.id::text as id
from wanted_types w
join lateral (
  select id from appointment_types t
  where t.practice_id = :'practice' and t.deleted_at is null
    and lower(t.name) = lower(w.name)
  order by t.created_at
  limit 1
) t on true;

-- Price list entries, next to the other services when there are any.
insert into products (practice_id, name, category, unit_price, taxable, inventory_tracked, reorder_point)
select :'practice', w.name,
  coalesce((select category from products
            where practice_id = :'practice' and deleted_at is null
              and name ilike '%telehealth%' and category is not null
            order by created_at limit 1), 'Services'),
  w.price, false, false, null
from wanted_types w
where not exists (
  select 1 from products p
  where p.practice_id = :'practice' and p.deleted_at is null
    and lower(p.name) = lower(w.name)
);

-- Offer the sessions on the public request page (after what is there now).
update booking_pages b
set config = b.config || jsonb_build_object('bookableTypeIds', (
      select coalesce(jsonb_agg(id order by ord), '[]'::jsonb) from (
        select picked.id, picked.ord from jsonb_array_elements_text(coalesce(b.config->'bookableTypeIds', '[]'::jsonb)) with ordinality as picked(id, ord)
        union all
        select tt.id, 1000 + tt.sort from tele_types tt
        where not (coalesce(b.config->'bookableTypeIds', '[]'::jsonb) ? tt.id)
      ) as ids
    )),
    updated_at = now()
where b.practice_id = :'practice' and b.deleted_at is null;

update practices
set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{telehealth}',
      coalesce(settings->'telehealth', '{}'::jsonb) || jsonb_build_object(
        'licensedStates', jsonb_build_array('FL'),
        'videoFirstStates', jsonb_build_array('FL'),
        'teleAdvice', jsonb_build_object(
          'typeIds', (select jsonb_agg(id order by sort) from tele_types),
          'requirePaidInvoice', (:'prepay')::boolean,
          'label', 'Nationwide Advice'))),
    updated_at = now()
where id = :'practice';

commit;
SQL

echo "DONE."
show
