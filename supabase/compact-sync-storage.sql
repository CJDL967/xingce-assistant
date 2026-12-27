-- Run after sync.sql as the project's database owner.
-- Only change the storage policy. No existing rows are updated or deleted.
begin;

set local lock_timeout = '3s';

-- Prefer inline compression for the many medium-sized question records.
-- PostgreSQL can still move exceptionally large values out of line.
alter table public.xingce_sync_records set (toast_tuple_target = 512);
alter table public.xingce_sync_records alter column body set storage main;

commit;

-- Verify the new policy and inspect the existing space footprint.
select
  pg_size_pretty(pg_total_relation_size(c.oid)) as sync_table_with_indexes,
  c.reloptions as table_storage_options,
  a.attstorage = 'm' as prefer_inline_storage
from pg_catalog.pg_class c
join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'body'
where c.oid = 'public.xingce_sync_records'::regclass;
