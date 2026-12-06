alter table public.jobs add column if not exists parent_job_id uuid unique references public.jobs(id);
create or replace function public.enqueue_followup_render(profile_job uuid) returns uuid
language plpgsql security definer set search_path=public as $$
declare source public.jobs; character uuid; result uuid; settings jsonb;
begin
 select * into source from jobs where id=profile_job and kind='profile' for update;
 if not found or not source.payload ? 'render_after' then raise exception 'Profile job has no follow-up'; end if;
 character=coalesce((source.payload->>'character_id')::uuid,source.id);
 settings=source.payload->'render_after';
 if not exists(select 1 from characters where id=character and user_id=source.user_id) then raise exception 'Character not ready'; end if;
 if not exists(select 1 from assets where id=(settings->>'motion_id')::uuid and user_id=source.user_id and kind='video') then raise exception 'Motion not found'; end if;
 if settings ? 'lora_id' and not exists(select 1 from assets where id=(settings->>'lora_id')::uuid and user_id=source.user_id and kind='lora') then raise exception 'LoRA not found'; end if;
 insert into jobs(user_id,kind,payload,parent_job_id) values(source.user_id,'render',settings||jsonb_build_object('character_id',character),profile_job) on conflict(parent_job_id) do nothing;
 select id into result from jobs where parent_job_id=profile_job;
 return result;
end $$;
revoke all on function public.enqueue_followup_render(uuid) from public,anon,authenticated;
grant execute on function public.enqueue_followup_render(uuid) to service_role;
