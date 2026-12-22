-- Truynin database schema (Supabase / Postgres).
-- Each case is one row owned by one user. Row-level security guarantees that
-- a signed-in user can only read and write their own rows.

create table if not exists public.cases (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  id         text        not null check (char_length(id) between 1 and 64),
  data       jsonb       not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id),
  constraint cases_data_is_object check (jsonb_typeof(data) = 'object'),
  constraint cases_data_size check (pg_column_size(data) <= 2000000)
);

alter table public.cases enable row level security;

drop policy if exists "Users read their own cases" on public.cases;
create policy "Users read their own cases" on public.cases
  for select to authenticated using ((select auth.uid()) = user_id);

drop policy if exists "Users create their own cases" on public.cases;
create policy "Users create their own cases" on public.cases
  for insert to authenticated with check ((select auth.uid()) = user_id);

drop policy if exists "Users update their own cases" on public.cases;
create policy "Users update their own cases" on public.cases
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

drop policy if exists "Users delete their own cases" on public.cases;
create policy "Users delete their own cases" on public.cases
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Signed-out visitors get no access at all.
revoke all on public.cases from anon;
grant select, insert, update, delete on public.cases to authenticated;

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists cases_touch_updated_at on public.cases;
create trigger cases_touch_updated_at before update on public.cases
  for each row execute function public.touch_updated_at();

-- Lets a signed-in user permanently delete their own account.
-- Their cases are removed by the ON DELETE CASCADE above.
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
