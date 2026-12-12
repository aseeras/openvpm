#!/bin/bash
# Removes test clients (and everything linked to them) and stray test messages
# from the practice, the same way the app archives records: rows are
# soft-deleted (deleted_at is set), nothing is erased.
#
#   sudo bash remove-test-records.sh --client ID[,ID...] [--message ID[,ID...]] [--source NAME]
#        shows what would be removed and changes nothing
#   sudo bash remove-test-records.sh --client ... [--message ...] --apply
#        takes a full database backup, then removes them in one transaction
#   sudo bash remove-test-records.sh --undo /root/openvpm-backups/<file>.undo.tsv
#        puts back exactly the rows one earlier run removed
#
# IDs may be full UUIDs or their first 8+ characters; each must match exactly
# one row. --message only accepts messages that are not linked to a client
# (linked ones go with their client). --source NAME also takes every client
# whose external_source is NAME (for example a loaded sample client list). Removing a client also removes its pets,
# appointments, visit records, invoices, messages and reminders, i.e. every
# row in any table that has deleted_at and points at the client, its pets,
# its appointments or its invoices.
#
# Before --apply changes anything it writes:
#   /root/openvpm-backups/<time>.dump      full pg_dump (custom format)
#   /root/openvpm-backups/<time>.undo.tsv  table + id of every row it removes
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
if [ -z "${MASTER_URL:-}" ]; then
  [ -f /root/zenpaws-admin.env ] || { echo "Run set-db-admin.sh first (no /root/zenpaws-admin.env)."; exit 1; }
  . /root/zenpaws-admin.env
fi
PSQL=(psql "$MASTER_URL" -v ON_ERROR_STOP=1 -Atq)
BACKUP_DIR=/root/openvpm-backups

CLIENTS="" MESSAGES="" SOURCE="" APPLY=0 UNDO=""
while [ $# -gt 0 ]; do
  case "$1" in
    --client) CLIENTS="${2:-}"; shift ;;
    --message) MESSAGES="${2:-}"; shift ;;
    --source) SOURCE="${2:-}"; shift ;;
    --apply) APPLY=1 ;;
    --undo) UNDO="${2:-}"; shift ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done

if [ -n "$UNDO" ]; then
  [ -f "$UNDO" ] || { echo "No such file: $UNDO"; exit 1; }
  {
    echo "begin;"
    echo "set local app.ledger_maintenance = 'on';"
    while IFS=$'\t' read -r tbl id ts; do
      [[ "$tbl" =~ ^[a-z_0-9]+$ && "$id" =~ ^[0-9a-f-]{36}$ ]] || continue
      echo "update \"$tbl\" set deleted_at = null where id = '$id' and deleted_at = '$ts'::timestamptz;"
    done < "$UNDO"
    echo "commit;"
  } | "${PSQL[@]}" >/dev/null
  echo "Restored the rows listed in $UNDO."
  exit 0
fi

[ -n "$CLIENTS$MESSAGES$SOURCE" ] || { echo "Give --client, --message and/or --source. Nothing was changed."; exit 1; }
[ -z "$SOURCE" ] || [[ "$SOURCE" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "Not a source name: $SOURCE. Nothing was changed."; exit 1; }

# Turn "abc12345,def67890" into a SQL array of prefixes, refusing anything odd.
to_array() {
  local out="" p
  IFS=',' read -ra parts <<< "$1"
  for p in "${parts[@]}"; do
    p=$(echo "$p" | tr -d ' ' | tr 'A-F' 'a-f')
    [ -z "$p" ] && continue
    [[ "$p" =~ ^[0-9a-f-]{8,36}$ ]] || { echo "Not an ID: $p. Nothing was changed." >&2; exit 1; }
    out="$out${out:+,}'$p'"
  done
  echo "array[$out]::text[]"
}
CLIENT_ARR=$(to_array "$CLIENTS")
MSG_ARR=$(to_array "$MESSAGES")

# Every prefix must match exactly one live row.
BAD=$("${PSQL[@]}" -F ' ' <<SQL
select 'client ' || p || ' matches ' || n || ' records' from (
  select p, (select count(*) from clients c where c.id::text like p || '%' and c.deleted_at is null) n from unnest($CLIENT_ARR) p) x where n <> 1
union all
select 'unlinked message ' || p || ' matches ' || n || ' records' from (
  select p, (select count(*) from communications m where m.id::text like p || '%' and m.deleted_at is null and m.client_id is null) n from unnest($MSG_ARR) p) y where n <> 1;
SQL
)
if [ -n "$BAD" ]; then
  echo "Each ID must match exactly one live record:"; echo "$BAD"; echo "Nothing was changed."; exit 1
fi

# Collect every live row to remove into a temp table, then show or apply it.
COLLECT=$(cat <<SQL
create temp table zp_target (tbl text, id uuid, label text);
insert into zp_target select 'clients', c.id, c.first_name || ' ' || c.last_name
  from clients c, unnest($CLIENT_ARR) p where c.id::text like p || '%' and c.deleted_at is null;
insert into zp_target select 'clients', c.id, c.first_name || ' ' || c.last_name
  from clients c where '$SOURCE' <> '' and c.external_source = '$SOURCE' and c.deleted_at is null
   and c.id not in (select id from zp_target);
insert into zp_target select 'patients', pt.id, pt.name
  from patients pt where pt.client_id in (select id from zp_target where tbl = 'clients') and pt.deleted_at is null;
insert into zp_target select 'communications', m.id, coalesce(m.subject, m.channel::text)
  from communications m, unnest($MSG_ARR) p where m.id::text like p || '%' and m.deleted_at is null and m.client_id is null;
do \$\$
declare r record; col text; n int; pass int;
begin
  -- pass 1: rows pointing at the clients/pets; passes 2-3: rows pointing at
  -- what pass 1 found (appointments, invoices, visits, notes ...).
  for pass in 1..3 loop
    for r in
      select t.table_name, k.column_name, case k.column_name
               when 'client_id' then 'clients' when 'patient_id' then 'patients'
               when 'appointment_id' then 'appointments' when 'invoice_id' then 'invoices'
               when 'encounter_id' then 'encounters' when 'soap_note_id' then 'soap_notes' end as parent
        from information_schema.columns t
        join information_schema.columns k on k.table_schema = t.table_schema and k.table_name = t.table_name
       where t.table_schema = 'public' and t.column_name = 'deleted_at'
         and k.column_name in ('client_id','patient_id','appointment_id','invoice_id','encounter_id','soap_note_id')
         and exists (select 1 from information_schema.columns i where i.table_schema = 'public' and i.table_name = t.table_name and i.column_name = 'id')
    loop
      execute format(
        'insert into zp_target select %L, x.id, null from %I x where x.deleted_at is null and x.%I in (select id from zp_target where tbl = %L) and x.id not in (select id from zp_target where tbl = %L)',
        r.table_name, r.table_name, r.column_name, r.parent, r.table_name);
    end loop;
  end loop;
end \$\$;
SQL
)

echo "Would remove:"
"${PSQL[@]}" -F ' ' <<SQL
$COLLECT
select '  ' || label || ' (' || tbl || ')' from zp_target where tbl in ('clients','patients') order by tbl, label;
select '  unlinked message: ' || label from zp_target where tbl = 'communications' and label is not null;
select '  ' || count(*) || ' linked ' || tbl from zp_target where label is null group by tbl order by tbl;
SQL

if [ "$APPLY" != 1 ]; then
  echo
  echo "Nothing was changed. Run again with --apply to back up and remove these."
  exit 0
fi

# Full backup first. pg_dump must be at least the database's major version.
mkdir -p "$BACKUP_DIR"; chmod 700 "$BACKUP_DIR"
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
SERVER_MAJOR=$("${PSQL[@]}" -c "show server_version_num" | cut -c1-2)
if ! command -v pg_dump >/dev/null || [ "$(pg_dump --version | grep -oE '[0-9]+' | head -1)" -lt "$SERVER_MAJOR" ]; then
  echo "Installing the PostgreSQL $SERVER_MAJOR backup tool..."
  if ! apt-get install -y -qq "postgresql-client-$SERVER_MAJOR" >/dev/null 2>&1; then
    apt-get install -y -qq curl ca-certificates >/dev/null
    install -d /usr/share/postgresql-common/pgdg
    curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
    . /etc/os-release
    echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $VERSION_CODENAME-pgdg main" > /etc/apt/sources.list.d/pgdg.list
    apt-get update -qq >/dev/null
    apt-get install -y -qq "postgresql-client-$SERVER_MAJOR" >/dev/null
  fi
fi
PG_DUMP=$(ls /usr/lib/postgresql/"$SERVER_MAJOR"/bin/pg_dump 2>/dev/null || command -v pg_dump)
echo "Backing up the database to $BACKUP_DIR/$STAMP.dump ..."
"$PG_DUMP" --format=custom --file="$BACKUP_DIR/$STAMP.dump" "$MASTER_URL" \
  || { echo "Backup failed. Nothing was changed."; rm -f "$BACKUP_DIR/$STAMP.dump"; exit 1; }
[ -s "$BACKUP_DIR/$STAMP.dump" ] || { echo "Backup is empty. Nothing was changed."; exit 1; }
echo "Backup OK ($(du -h "$BACKUP_DIR/$STAMP.dump" | cut -f1))."

UNDO_FILE="$BACKUP_DIR/$STAMP.undo.tsv"
"${PSQL[@]}" -F $'\t' > "$UNDO_FILE" <<SQL
begin;
-- Lets the table owner archive locked clinical rows (signed notes, allergies)
-- for this transaction only, the same switch the app's maintenance uses.
set local app.ledger_maintenance = 'on';
$COLLECT
create temp table zp_now as select now() as ts;
do \$\$
declare r record;
begin
  for r in select distinct tbl from zp_target loop
    execute format('update %I set deleted_at = (select ts from zp_now) where id in (select id from zp_target where tbl = %L) and deleted_at is null', r.tbl, r.tbl);
  end loop;
end \$\$;
select tbl, id, (select ts from zp_now) from zp_target;
commit;
SQL
echo "Removed $(wc -l < "$UNDO_FILE") records."
echo "To put them back: sudo bash $0 --undo $UNDO_FILE"
