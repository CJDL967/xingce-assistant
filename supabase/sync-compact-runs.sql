-- Run after sync.sql on PostgreSQL 15+. This changes only how future writes are stored.
begin;
set local lock_timeout = '3s';

do $$
begin
  if to_regclass('public.xingce_sync_rows') is null then
    alter table public.xingce_sync_records rename to xingce_sync_rows;
  end if;
end
$$;

create table if not exists public.xingce_sync_runs (
  owner uuid not null references auth.users(id) on delete cascade,
  id text not null check (length(id) between 1 and 100),
  config jsonb not null check (jsonb_typeof(config) = 'object' and coalesce(config ->> 'id' = id, false)),
  primary key (owner, id)
);
alter table public.xingce_sync_runs enable row level security;
revoke all on public.xingce_sync_runs from public, anon, authenticated;
grant select on public.xingce_sync_runs to authenticated;
drop policy if exists xingce_read_own_runs on public.xingce_sync_runs;
create policy xingce_read_own_runs on public.xingce_sync_runs for select
  to authenticated using ((select auth.uid()) = owner);

alter table public.xingce_sync_rows add column if not exists run_ref text;
alter table public.xingce_sync_rows drop constraint if exists xingce_sync_rows_run_ref_fkey;
alter table public.xingce_sync_rows
  add constraint xingce_sync_rows_run_ref_fkey foreign key (owner, run_ref)
  references public.xingce_sync_runs(owner, id) not valid;

-- Preserve the REST endpoint, field names, revision order and per-account RLS for existing clients.
create or replace view public.xingce_sync_records with (security_invoker = true) as
select stored.owner, stored.kind, stored.id,
  case when stored.run_ref is null then stored.body
    else jsonb_set(stored.body, '{run}', shared.config || (stored.body -> 'run'))
  end as body,
  stored.revision
from public.xingce_sync_rows stored
left join public.xingce_sync_runs shared on shared.owner = stored.owner and shared.id = stored.run_ref;
revoke all on public.xingce_sync_records from public, anon, authenticated;
grant select on public.xingce_sync_records to authenticated;

create or replace function public.xingce_sync_push(changes jsonb) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  account uuid := auth.uid();
  item record;
  shared_config jsonb;
  ref text;
  stored_body jsonb;
begin
  if account is null then
    raise sqlstate '42501' using message = 'Sign-in required';
  end if;
  if changes is null or jsonb_typeof(changes) <> 'array' or jsonb_array_length(changes) > 100 then
    raise sqlstate '22023' using message = 'Invalid sync batch';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(account::text, 0));
  for item in
    select entry ->> 'kind' as kind, entry ->> 'id' as id,
      nullif(entry -> 'body', 'null'::jsonb) as body, entry -> 'seed' = 'true'::jsonb as seed
    from jsonb_array_elements(changes) as rows(entry)
  loop
    ref := null;
    stored_body := item.body;
    if item.kind = 'attempt' and jsonb_typeof(item.body -> 'run') = 'object'
        and not exists (select 1 from public.xingce_sync_rows
          where owner = account and kind = item.kind and id = item.id) then
      shared_config := (item.body -> 'run') - array['position', 'marked'];
      ref := shared_config ->> 'id';
      if length(ref) between 1 and 100 then
        insert into public.xingce_sync_runs(owner, id, config) values (account, ref, shared_config)
        on conflict (owner, id) do nothing;
        if exists (select 1 from public.xingce_sync_runs shared
            where shared.owner = account and shared.id = ref and shared.config = shared_config) then
          stored_body := jsonb_set(item.body, '{run}', (item.body -> 'run') - array(
            select jsonb_object_keys(shared_config)
          ));
        else
          ref := null;
        end if;
      else
        ref := null;
      end if;
    end if;
    insert into public.xingce_sync_rows as stored(owner, kind, id, body, revision, run_ref)
      values (account, item.kind, item.id, stored_body, nextval('public.xingce_sync_revision'), ref)
    on conflict (owner, kind, id) do update
      set body = excluded.body, revision = excluded.revision, run_ref = excluded.run_ref
      where (excluded.kind = 'attempt' and excluded.body is null and stored.body is not null)
         or (excluded.kind = 'preference' and not coalesce(item.seed, false)
             and stored.body is distinct from excluded.body);
  end loop;
end
$$;

revoke all on function public.xingce_sync_push(jsonb) from public, anon, authenticated;
grant execute on function public.xingce_sync_push(jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
