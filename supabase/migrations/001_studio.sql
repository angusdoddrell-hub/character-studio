create extension if not exists pgcrypto;
create table public.assets (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
 kind text not null check(kind in ('image','video','lora')), name text not null,
 path text not null unique, size bigint not null check(size > 0), created_at timestamptz not null default now(),
 check(split_part(path,'/',1) = user_id::text)
);
create table public.characters (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
 asset_id uuid not null references public.assets, name text not null, bio text not null, appearance text not null,
 visual_prompt text not null, tags jsonb not null default '[]', model text not null, created_at timestamptz not null default now()
);
create table public.jobs (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
 kind text not null check(kind in ('import','profile','render')), payload jsonb not null,
 status text not null default 'queued' check(status in ('queued','running','complete','failed')),
 stage text not null default 'Waiting for worker', error text, prompt_id text, result jsonb,
 lease_until timestamptz, worker_id uuid, attempts integer not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index jobs_queue on public.jobs(status,created_at);
create table public.generations (
 id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
 character_id uuid not null references public.characters on delete cascade, job_id uuid not null unique references public.jobs,
 asset_id uuid not null references public.assets, caption text not null, prompt text not null, settings jsonb not null,
 workflow_version text not null, created_at timestamptz not null default now()
);
alter table public.assets enable row level security;
alter table public.characters enable row level security;
alter table public.jobs enable row level security;
alter table public.generations enable row level security;
create policy own_assets_read on public.assets for select to authenticated using(user_id=auth.uid());
create policy own_assets_insert on public.assets for insert to authenticated with check(user_id=auth.uid());
create policy own_characters_read on public.characters for select to authenticated using(user_id=auth.uid());
create policy own_characters_edit on public.characters for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
-- Only editable profile fields are writable by clients; reference ownership cannot be changed.
revoke update on public.characters from authenticated;
grant update(name,bio,appearance,visual_prompt,tags) on public.characters to authenticated;
create policy own_jobs on public.jobs for select to authenticated using(user_id=auth.uid());
create policy own_generations on public.generations for select to authenticated using(user_id=auth.uid());
insert into storage.buckets(id,name,public,file_size_limit) values('studio','studio',false,5368709120) on conflict(id) do nothing;
create policy studio_read on storage.objects for select to authenticated using(bucket_id='studio' and (storage.foldername(name))[1]=auth.uid()::text);
create policy studio_upload on storage.objects for insert to authenticated with check(bucket_id='studio' and (storage.foldername(name))[1]=auth.uid()::text);

create or replace function public.enqueue_owned_job(owner uuid, job_kind text, job_payload jsonb) returns public.jobs
language plpgsql security definer set search_path=public as $$
declare result public.jobs; item uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
 if (select count(*) from public.jobs where user_id=owner and status in ('queued','running')) >= 12 then raise exception 'Queue full: wait for existing jobs'; end if;
 if job_kind='profile' then
   if not exists(select 1 from assets where id=(job_payload->>'asset_id')::uuid and user_id=owner and kind='image') then raise exception 'Image not found'; end if;
   if job_payload ? 'character_id' and not exists(select 1 from characters where id=(job_payload->>'character_id')::uuid and user_id=owner) then raise exception 'Character not found'; end if;
 elsif job_kind='render' then
   if not exists(select 1 from characters where id=(job_payload->>'character_id')::uuid and user_id=owner) then raise exception 'Character not found'; end if;
   if not exists(select 1 from assets where id=(job_payload->>'motion_id')::uuid and user_id=owner and kind='video') then raise exception 'Motion not found'; end if;
   if job_payload ? 'lora_id' and not exists(select 1 from assets where id=(job_payload->>'lora_id')::uuid and user_id=owner and kind='lora') then raise exception 'LoRA not found'; end if;
 elsif job_kind <> 'import' then raise exception 'Unknown job kind'; end if;
 insert into jobs(user_id,kind,payload) values(owner,job_kind,job_payload) returning * into result;
 return result;
end $$;
revoke all on function public.enqueue_owned_job(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.enqueue_owned_job(uuid,text,jsonb) to service_role;

create or replace function public.claim_job(worker uuid) returns setof public.jobs
language plpgsql security definer set search_path=public as $$
begin
 -- Reclaim only expired leases. Prompt IDs persist so GPU work is not submitted twice.
 update jobs set status='failed',error='Worker lease expired repeatedly',updated_at=now() where status='running' and lease_until<now() and attempts>=3;
 return query update jobs set status='running', worker_id=worker, lease_until=now()+interval '2 minutes', attempts=attempts+1,updated_at=now()
 where id=(select id from jobs where status='queued' or (status='running' and lease_until<now() and attempts<3) order by created_at for update skip locked limit 1) returning *;
end $$;
revoke all on function public.claim_job(uuid) from public,anon,authenticated;
grant execute on function public.claim_job(uuid) to service_role;
