-- Apply after 001_studio.sql. CPU work can run while the paid GPU is off.
create table if not exists public.worker_status (
 id uuid primary key, role text not null check(role in ('cpu','gpu','all')),
 engines text[] not null default '{}', last_seen timestamptz not null default now()
);
alter table public.worker_status enable row level security;
-- Read through the authenticated server API; no direct browser access.
revoke all on public.worker_status from anon, authenticated;
grant all on public.worker_status to service_role;

create or replace function public.claim_job_for_worker(worker uuid, job_kinds text[]) returns setof public.jobs
language plpgsql security definer set search_path=public as $$
begin
 if cardinality(job_kinds)=0 or not job_kinds <@ array['import','profile','render']::text[] then
   raise exception 'Invalid job kinds';
 end if;
 update jobs set status='failed',error='Worker lease expired repeatedly',updated_at=now()
 where status='running' and lease_until<now() and attempts>=3 and kind=any(job_kinds);
 return query update jobs set status='running',worker_id=worker,lease_until=now()+interval '2 minutes',attempts=attempts+1,updated_at=now()
 where id=(select id from jobs where kind=any(job_kinds) and (status='queued' or (status='running' and lease_until<now() and attempts<3))
 order by created_at for update skip locked limit 1) returning *;
end $$;
revoke all on function public.claim_job_for_worker(uuid,text[]) from public,anon,authenticated;
grant execute on function public.claim_job_for_worker(uuid,text[]) to service_role;
