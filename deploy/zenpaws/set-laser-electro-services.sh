#!/bin/bash
# Adds the services that go with a Class IV therapy laser and a veterinary
# electroacupuncture unit to the price list and the schedule, and offers the
# two new visit types on the public request page.
#
#   sudo bash set-laser-electro-services.sh          # apply (safe to re-run)
#   sudo bash set-laser-electro-services.sh --show   # only list what is set now
#
# What it changes:
#   - Price list: adds or re-prices the entries below (matched by exact name).
#     Other laser or electroacupuncture entries are listed, never changed or
#     deleted, so they can be tidied by hand in the staff app.
#   - Visit types: adds "Laser therapy visit" (30 min) and
#     "Complete pain-relief session" (60 min) if missing, and adds them to the
#     request page after the visit types already offered there.
# Prices and names can be changed later in the staff app.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
. /root/zenpaws-admin.env
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)

PRACTICE=$("${PSQL[@]}" -c "select id from practices where deleted_at is null order by created_at limit 1")
[ -n "$PRACTICE" ] || { echo "No practice found. Nothing was changed."; exit 1; }

show() {
  echo "Laser and electroacupuncture price list entries:"
  "${PSQL[@]}" -c "select '  - ' || name || ': \$' || to_char(unit_price, 'FM999990.00') from products where practice_id = '$PRACTICE' and deleted_at is null and (name ilike '%laser%' or name ilike '%electro%' or name ilike '%pain-relief%') order by name"
  echo "Visit types on the request page:"
  "${PSQL[@]}" -c "select '  - ' || t.name || ' (' || t.duration_minutes || ' min)' from booking_pages b cross join lateral jsonb_array_elements_text(coalesce(b.config->'bookableTypeIds', '[]'::jsonb)) with ordinality as picked(id, ord) join appointment_types t on t.id::text = picked.id and t.deleted_at is null where b.practice_id = '$PRACTICE' and b.deleted_at is null order by picked.ord"
}

if [ "${1:-}" = "--show" ]; then show; exit 0; fi

"${PSQL[@]}" -v practice="$PRACTICE" <<'SQL'
begin;

create temporary table wanted_items (name text, price numeric) on commit drop;
insert into wanted_items values
  ('Laser therapy add-on, one area',          50),
  ('Laser therapy add-on, two or more areas', 75),
  ('Laser therapy visit',                    110),
  ('Laser therapy package, 6 visits',        600),
  ('Complete pain-relief session',           195),
  ('Electroacupuncture add-on',               30);

update products p
set unit_price = w.price, updated_at = now()
from wanted_items w
where p.practice_id = :'practice' and p.deleted_at is null
  and lower(p.name) = lower(w.name) and p.unit_price is distinct from w.price;

insert into products (practice_id, name, category, unit_price, taxable, inventory_tracked, reorder_point)
select :'practice', w.name,
  coalesce((select category from products
            where practice_id = :'practice' and deleted_at is null
              and (name ilike '%acupuncture%' or name ilike '%laser%') and category is not null
            order by created_at limit 1), 'Services'),
  w.price, false, false, null
from wanted_items w
where not exists (
  select 1 from products p
  where p.practice_id = :'practice' and p.deleted_at is null
    and lower(p.name) = lower(w.name)
);

create temporary table wanted_types (name text, minutes int, color text, sort int) on commit drop;
insert into wanted_types values
  ('Laser therapy visit',          30, '#DC2626', 1),
  ('Complete pain-relief session', 60, '#9333EA', 2);

insert into appointment_types (practice_id, name, duration_minutes, color, requires_doctor)
select :'practice', w.name, w.minutes, w.color, 1
from wanted_types w
where not exists (
  select 1 from appointment_types t
  where t.practice_id = :'practice' and t.deleted_at is null
    and lower(t.name) = lower(w.name)
);

create temporary table new_types on commit drop as
select w.sort, t.id::text as id
from wanted_types w
join lateral (
  select id from appointment_types t
  where t.practice_id = :'practice' and t.deleted_at is null
    and lower(t.name) = lower(w.name)
  order by t.created_at
  limit 1
) t on true;

update booking_pages b
set config = b.config || jsonb_build_object('bookableTypeIds', (
      select coalesce(jsonb_agg(id order by ord), '[]'::jsonb) from (
        select picked.id, picked.ord from jsonb_array_elements_text(coalesce(b.config->'bookableTypeIds', '[]'::jsonb)) with ordinality as picked(id, ord)
        union all
        select nt.id, 1000 + nt.sort from new_types nt
        where not (coalesce(b.config->'bookableTypeIds', '[]'::jsonb) ? nt.id)
      ) as ids
    )),
    updated_at = now()
where b.practice_id = :'practice' and b.deleted_at is null;

commit;
SQL

echo "DONE."
show
echo "Other laser or electroacupuncture entries listed above were left as they are; edit or remove any that are out of date in the staff app."
