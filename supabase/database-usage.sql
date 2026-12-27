begin;

create or replace function public.xingce_database_usage() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select case when auth.uid() is not null then jsonb_build_object(
    'used_bytes', (select sum(pg_database_size(datname)) from pg_catalog.pg_database),
    'limit_bytes', 500000000,
    'sync_table_bytes', pg_catalog.pg_total_relation_size(coalesce(
      pg_catalog.to_regclass('public.xingce_sync_rows'), pg_catalog.to_regclass('public.xingce_sync_records')
    )) + coalesce(pg_catalog.pg_total_relation_size(pg_catalog.to_regclass('public.xingce_sync_runs')), 0)
  ) end;
$$;

revoke all on function public.xingce_database_usage() from public, anon, authenticated;
grant execute on function public.xingce_database_usage() to authenticated;

commit;
