-- Truynin billing & plan limits (run after schema.sql).
--
-- How money flows:
--   1. A user signs up and gets a 14-day trial of the Solo plan (no card needed).
--   2. They upgrade with Stripe Checkout (edge function `billing-checkout`).
--   3. Stripe calls `stripe-webhook`, which writes their plan into `billing_accounts`.
--   4. Limits below are enforced in the database and in the `agent` function,
--      so they can't be bypassed from the browser.
--
-- Users can READ their own billing row and usage, never write them. Only the
-- edge functions (service role) write.

-- ------------------------------------------------------------------ plans
create table if not exists public.plans (
  id              text primary key,
  name            text    not null,
  max_open_cases  integer,           -- null = unlimited
  ai_runs_month   integer not null,
  price_monthly   integer not null,  -- USD cents, for display only; Stripe is the source of truth
  sort            integer not null default 0
);

insert into public.plans (id, name, max_open_cases, ai_runs_month, price_monthly, sort) values
  ('free', 'Free',  3,    10,     0, 0),
  ('solo', 'Solo',  50,   300, 4900, 1),
  ('pro',  'Pro',   null, 1000, 9900, 2)
on conflict (id) do update set
  name = excluded.name, max_open_cases = excluded.max_open_cases,
  ai_runs_month = excluded.ai_runs_month, price_monthly = excluded.price_monthly, sort = excluded.sort;

alter table public.plans enable row level security;
drop policy if exists "Anyone reads plans" on public.plans;
create policy "Anyone reads plans" on public.plans for select to anon, authenticated using (true);
revoke all on public.plans from anon, authenticated;
grant select on public.plans to anon, authenticated;

-- ------------------------------------------------------- billing accounts
create table if not exists public.billing_accounts (
  user_id                uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id     text unique,
  stripe_subscription_id text unique,
  plan                   text not null default 'free' references public.plans (id),
  status                 text not null default 'none',  -- Stripe subscription status, or 'none'
  current_period_end     timestamptz,
  cancel_at_period_end   boolean not null default false,
  updated_at             timestamptz not null default now()
);

alter table public.billing_accounts enable row level security;
drop policy if exists "Users read their own billing" on public.billing_accounts;
create policy "Users read their own billing" on public.billing_accounts
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.billing_accounts from anon, authenticated;
grant select on public.billing_accounts to authenticated;

-- ---------------------------------------------------------------- AI usage
create table if not exists public.ai_usage (
  user_id uuid not null references auth.users (id) on delete cascade,
  period  date not null,               -- first day of the month (UTC)
  runs    integer not null default 0,
  primary key (user_id, period)
);

alter table public.ai_usage enable row level security;
drop policy if exists "Users read their own usage" on public.ai_usage;
create policy "Users read their own usage" on public.ai_usage
  for select to authenticated using ((select auth.uid()) = user_id);
revoke all on public.ai_usage from anon, authenticated;
grant select on public.ai_usage to authenticated;

-- ------------------------------------------------------------ entitlements
-- The plan a user effectively has right now:
--   paid & active subscription -> that plan
--   within 14 days of sign-up  -> 'solo' (trial)
--   otherwise                  -> 'free'
create or replace function public.effective_plan(uid uuid)
returns table (plan text, trial_ends_at timestamptz, on_trial boolean)
language sql stable security definer set search_path = '' as $$
  with u as (select created_at + interval '14 days' as trial_end from auth.users where id = uid),
       b as (select ba.plan, ba.status from public.billing_accounts ba where ba.user_id = uid)
  select
    case
      when (select status from b) in ('active', 'trialing', 'past_due') then (select b.plan from b)
      when now() < (select trial_end from u) then 'solo'
      else 'free'
    end,
    (select trial_end from u),
    coalesce((select status from b), 'none') not in ('active', 'trialing', 'past_due') and now() < (select trial_end from u);
$$;
revoke all on function public.effective_plan(uuid) from public, anon, authenticated;

-- What the signed-in user sees in the app: plan, limits and usage.
create or replace function public.my_entitlements()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  ep record; p record; b record;
  used integer; open_cases integer;
begin
  if uid is null then raise exception 'Not signed in'; end if;
  select * into ep from public.effective_plan(uid);
  select * into p from public.plans where id = ep.plan;
  select * into b from public.billing_accounts where user_id = uid;
  select coalesce(runs, 0) into used from public.ai_usage
    where user_id = uid and period = date_trunc('month', now() at time zone 'utc')::date;
  select count(*) into open_cases from public.cases
    where user_id = uid and coalesce(data->>'status', '') <> 'Closed';
  return jsonb_build_object(
    'plan', p.id, 'plan_name', p.name,
    'on_trial', ep.on_trial, 'trial_ends_at', ep.trial_ends_at,
    'max_open_cases', p.max_open_cases, 'open_cases', open_cases,
    'ai_runs_month', p.ai_runs_month, 'ai_runs_used', coalesce(used, 0),
    'subscription_status', coalesce(b.status, 'none'),
    'current_period_end', b.current_period_end,
    'cancel_at_period_end', coalesce(b.cancel_at_period_end, false),
    'has_customer', b.stripe_customer_id is not null
  );
end;
$$;
revoke all on function public.my_entitlements() from public, anon;
grant execute on function public.my_entitlements() to authenticated;

-- Reserve one AI run for a user if they have quota left. Called by the
-- `agent` edge function with the service role. Returns the new count, or
-- null when the monthly limit is reached.
create or replace function public.consume_ai_run(uid uuid)
returns integer language plpgsql volatile security definer set search_path = '' as $$
declare
  lim integer; n integer;
  per date := date_trunc('month', now() at time zone 'utc')::date;
begin
  select p.ai_runs_month into lim from public.effective_plan(uid) ep join public.plans p on p.id = ep.plan;
  insert into public.ai_usage (user_id, period, runs) values (uid, per, 0)
    on conflict (user_id, period) do nothing;
  update public.ai_usage set runs = runs + 1
    where user_id = uid and period = per and runs < lim
    returning runs into n;
  return n;
end;
$$;
revoke all on function public.consume_ai_run(uuid) from public, anon, authenticated;
grant execute on function public.consume_ai_run(uuid) to service_role;

-- Give a run back when the AI call failed after quota was reserved.
create or replace function public.refund_ai_run(uid uuid)
returns void language sql volatile security definer set search_path = '' as $$
  update public.ai_usage set runs = greatest(runs - 1, 0)
  where user_id = uid and period = date_trunc('month', now() at time zone 'utc')::date;
$$;
revoke all on function public.refund_ai_run(uuid) from public, anon, authenticated;
grant execute on function public.refund_ai_run(uuid) to service_role;

-- -------------------------------------------------- open-case limit (DB-enforced)
-- Blocks creating a new open case, or reopening a closed one, past the plan limit.
-- Existing cases are never deleted or hidden on downgrade: they stay readable
-- and editable, the user just can't add more open ones.
create or replace function public.enforce_case_limit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  lim integer; open_count integer;
begin
  if coalesce(new.data->>'status', '') = 'Closed' then return new; end if;
  if tg_op = 'UPDATE' and coalesce(old.data->>'status', '') <> 'Closed' then return new; end if;
  -- The app saves with upsert, which fires the INSERT trigger even for an
  -- existing row: an edit to a case that is already open is always allowed.
  if tg_op = 'INSERT' and exists (select 1 from public.cases
      where user_id = new.user_id and id = new.id and coalesce(data->>'status', '') <> 'Closed') then
    return new;
  end if;
  select p.max_open_cases into lim from public.effective_plan(new.user_id) ep join public.plans p on p.id = ep.plan;
  if lim is null then return new; end if;
  select count(*) into open_count from public.cases
    where user_id = new.user_id and id <> new.id and coalesce(data->>'status', '') <> 'Closed';
  if open_count >= lim then
    raise exception 'PLAN_LIMIT: your plan allows % open cases. Upgrade to add more.', lim
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists cases_enforce_limit on public.cases;
create trigger cases_enforce_limit before insert or update on public.cases
  for each row execute function public.enforce_case_limit();
