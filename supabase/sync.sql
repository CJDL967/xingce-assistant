begin;

create sequence if not exists public.xingce_sync_revision as bigint;

create table if not exists public.xingce_sync_records (
  owner uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('attempt', 'activity', 'preference')),
  id text not null check (length(id) between 1 and 100),
  body jsonb,
  revision bigint not null,
  primary key (owner, kind, id),
  check (
    (kind = 'attempt' and body is null) or
    (kind in ('attempt', 'activity') and body is not null and jsonb_typeof(body) = 'object'
      and coalesce(body ->> 'id' = id, false)) or
    (kind = 'preference' and body is not null)
  )
);
create index if not exists xingce_sync_records_feed on public.xingce_sync_records(owner, revision);

alter table public.xingce_sync_records enable row level security;
revoke all on public.xingce_sync_records from public, anon, authenticated;
grant select on public.xingce_sync_records to authenticated;
revoke all on sequence public.xingce_sync_revision from public, anon, authenticated;

drop policy if exists xingce_read_own_records on public.xingce_sync_records;
create policy xingce_read_own_records on public.xingce_sync_records for select
  to authenticated using ((select auth.uid()) = owner);

create or replace function public.xingce_sync_push(changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  account uuid := auth.uid();
  item record;
begin
  if account is null then
    raise sqlstate '42501' using message = 'Sign-in required';
  end if;
  if changes is null or jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 100 then
    raise sqlstate '22023' using message = 'Invalid sync batch';
  end if;

  -- The account lock keeps revisions in commit order within each device feed.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text, 0));
  for item in
    select entry ->> 'kind' as kind, entry ->> 'id' as id,
      nullif(entry -> 'body', 'null'::jsonb) as body, entry -> 'seed' = 'true'::jsonb as seed
    from jsonb_array_elements(changes) as rows(entry)
  loop
    insert into public.xingce_sync_records as stored(owner, kind, id, body, revision)
      values (account, item.kind, item.id, item.body, nextval('public.xingce_sync_revision'))
    on conflict (owner, kind, id) do update
      set body = excluded.body, revision = excluded.revision
      where (excluded.kind = 'attempt' and excluded.body is null and stored.body is not null)
         or (excluded.kind = 'preference' and not coalesce(item.seed, false)
             and stored.body is distinct from excluded.body);
  end loop;
end
$$;

revoke all on function public.xingce_sync_push(jsonb) from public, anon, authenticated;
grant execute on function public.xingce_sync_push(jsonb) to authenticated;

commit;
