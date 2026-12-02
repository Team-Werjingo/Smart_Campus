-- Run in Supabase SQL Editor after fixes.sql and the main application schema.
-- Re-run this file when upgrading an existing deployment to finder-reviewed claims.

create table if not exists public.found_item_verification_hints (
  found_id uuid primary key references public.found_items(id) on delete cascade,
  hint text not null check (char_length(trim(hint)) between 10 and 500),
  created_at timestamptz not null default now()
);

alter table public.found_item_verification_hints enable row level security;
revoke all on public.found_item_verification_hints from public, anon, authenticated;
grant select on public.found_item_verification_hints to service_role;

create table if not exists public.ownership_verifications (
  lost_id uuid not null references public.lost_items(id) on delete cascade,
  found_id uuid not null references public.found_items(id) on delete cascade,
  claimant_id uuid not null references auth.users(id) on delete cascade,
  questions jsonb not null,
  answer_key jsonb not null,
  claimant_answers jsonb,
  attempts integer not null default 0 check (attempts between 0 and 3),
  status text not null default 'pending'
    check (status in ('pending', 'awaiting_finder', 'verified', 'rejected', 'locked')),
  decision_note text check (decision_note is null or char_length(decision_note) <= 500),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (lost_id, found_id)
);

alter table public.ownership_verifications
  add column if not exists claimant_answers jsonb,
  add column if not exists decision_note text,
  add column if not exists reviewed_at timestamptz;

alter table public.ownership_verifications
  drop constraint if exists ownership_verifications_status_check;
alter table public.ownership_verifications
  add constraint ownership_verifications_status_check
  check (status in ('pending', 'awaiting_finder', 'verified', 'rejected', 'locked'));
alter table public.ownership_verifications
  drop constraint if exists ownership_verifications_decision_note_check;
alter table public.ownership_verifications
  add constraint ownership_verifications_decision_note_check
  check (decision_note is null or char_length(decision_note) <= 500);

update public.ownership_verifications
set status = 'pending',
    attempts = 0,
    claimant_answers = null,
    decision_note = null,
    reviewed_at = null
where status in ('verified', 'locked')
  and claimant_answers is null
  and reviewed_at is null;

alter table public.ownership_verifications enable row level security;
revoke all on public.ownership_verifications from public, anon, authenticated;
grant all on public.ownership_verifications to service_role;

create or replace function public.set_found_item_verification_hint(
  p_found_id uuid,
  p_hint text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if char_length(trim(coalesce(p_hint, ''))) not between 10 and 500 then
    raise exception 'Private clue must be between 10 and 500 characters';
  end if;

  if not exists (
    select 1 from public.found_items
    where id = p_found_id and user_id = auth.uid()
  ) then
    raise exception 'You can only add a private clue to your own found report';
  end if;

  if exists (
    select 1 from public.ownership_verifications
    where found_id = p_found_id
      and (status in ('awaiting_finder', 'verified', 'rejected', 'locked') or attempts > 0)
  ) then
    raise exception 'A private clue cannot be changed after verification attempts begin';
  end if;

  insert into public.found_item_verification_hints (found_id, hint)
  values (p_found_id, trim(p_hint))
  on conflict (found_id) do update
    set hint = excluded.hint, created_at = now();

  delete from public.ownership_verifications
  where found_id = p_found_id and attempts = 0;
end;
$$;

revoke all on function public.set_found_item_verification_hint(uuid, text)
  from public, anon;
grant execute on function public.set_found_item_verification_hint(uuid, text)
  to authenticated;

drop function if exists public.record_ownership_attempt(uuid, uuid, uuid, boolean);

create or replace function public.list_pending_ownership_claims()
returns table (
  lost_id uuid,
  found_id uuid,
  claimant_name text,
  lost_description text,
  found_description text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select ov.lost_id,
         ov.found_id,
         coalesce(p.full_name, 'Lost item claimant'),
         li.description,
         fi.description,
         ov.created_at
  from public.ownership_verifications ov
  join public.found_items fi on fi.id = ov.found_id
  join public.lost_items li on li.id = ov.lost_id
  left join public.profiles p on p.id = ov.claimant_id
  where fi.user_id = auth.uid()
    and ov.status = 'awaiting_finder'
  order by ov.created_at desc
$$;

create or replace function public.get_ownership_claim_for_finder(
  p_lost_id uuid,
  p_found_id uuid
)
returns table (
  claimant_name text,
  questions jsonb,
  claimant_answers jsonb,
  status text,
  decision_note text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(p.full_name, 'Lost item claimant'),
         ov.questions,
         ov.claimant_answers,
         ov.status,
         ov.decision_note,
         ov.created_at
  from public.ownership_verifications ov
  join public.found_items fi on fi.id = ov.found_id
  left join public.profiles p on p.id = ov.claimant_id
  where ov.lost_id = p_lost_id
    and ov.found_id = p_found_id
    and fi.user_id = auth.uid()
$$;

create or replace function public.review_ownership_claim(
  p_lost_id uuid,
  p_found_id uuid,
  p_approve boolean,
  p_decision_note text default null
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  if p_decision_note is not null and char_length(trim(p_decision_note)) > 500 then
    raise exception 'Decision note must be 500 characters or fewer';
  end if;

  update public.ownership_verifications ov
  set status = case when p_approve then 'verified' else 'rejected' end,
      decision_note = case when p_approve then null else nullif(trim(p_decision_note), '') end,
      reviewed_at = now()
  from public.found_items fi
  where ov.lost_id = p_lost_id
    and ov.found_id = p_found_id
    and ov.status = 'awaiting_finder'
    and fi.id = ov.found_id
    and fi.user_id = auth.uid()
  returning ov.status into v_status;

  if v_status is null then
    raise exception 'No pending ownership claim found or you are not its finder';
  end if;

  return v_status;
end;
$$;

revoke all on function public.list_pending_ownership_claims() from public, anon;
revoke all on function public.get_ownership_claim_for_finder(uuid, uuid) from public, anon;
revoke all on function public.review_ownership_claim(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.list_pending_ownership_claims() to authenticated;
grant execute on function public.get_ownership_claim_for_finder(uuid, uuid) to authenticated;
grant execute on function public.review_ownership_claim(uuid, uuid, boolean, text) to authenticated;

create or replace function public.can_access_verified_match(
  p_lost_id uuid,
  p_found_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.ownership_verifications ov
    join public.lost_items li on li.id = ov.lost_id
    join public.found_items fi on fi.id = ov.found_id
    where ov.lost_id = p_lost_id
      and ov.found_id = p_found_id
      and ov.status = 'verified'
      and auth.uid() in (li.user_id, fi.user_id)
  )
$$;

revoke all on function public.can_access_verified_match(uuid, uuid)
  from public, anon;
grant execute on function public.can_access_verified_match(uuid, uuid)
  to authenticated, service_role;

alter table public.messages enable row level security;

drop policy if exists messages_verified_select on public.messages;
create policy messages_verified_select on public.messages
  for select to authenticated
  using (public.can_access_verified_match(lost_id, found_id));

drop policy if exists messages_verified_insert on public.messages;
create policy messages_verified_insert on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.can_access_verified_match(lost_id, found_id)
  );

drop policy if exists messages_verified_guard on public.messages;
create policy messages_verified_guard on public.messages
  as restrictive for all to authenticated
  using (public.can_access_verified_match(lost_id, found_id))
  with check (
    sender_id = auth.uid()
    and public.can_access_verified_match(lost_id, found_id)
  );
