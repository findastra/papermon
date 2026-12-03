-- Run once in the account project's SQL editor. No public access to collections.
create table public.card_collections (
  user_id uuid not null references auth.users(id) on delete cascade,
  pmcid text not null check (pmcid ~ '^PMC[0-9]{1,12}$'),
  paper jsonb not null check (jsonb_typeof(paper) = 'object' and paper ? 'pmcid' and paper->>'pmcid' = pmcid),
  collected_at timestamptz not null default now(),
  primary key (user_id, pmcid)
);
alter table public.card_collections enable row level security;
revoke all on public.card_collections from anon;
grant select, insert, delete on public.card_collections to authenticated;
create policy "Read own cards" on public.card_collections for select to authenticated using ((select auth.uid()) = user_id);
create policy "Collect own cards" on public.card_collections for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Remove own cards" on public.card_collections for delete to authenticated using ((select auth.uid()) = user_id);
-- Usernames are private account metadata supplied during email signup.
-- Do not use user metadata for authorization. Ownership uses auth.uid() only.
