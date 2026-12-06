alter table public.assets add column if not exists storage text not null default 'supabase' check(storage in ('local','supabase'));
-- New local uploads are registered by the authenticated application server.
