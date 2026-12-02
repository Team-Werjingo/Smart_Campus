-- Run in Supabase SQL Editor after fixes.sql and the main application schema.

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
  attempts integer not null default 0 check (attempts between 0 and 3),
  status text not null default 'pending'
    check (status in ('pending', 'verified', 'locked')),
  created_at timestamptz not null default now(),
  primary key (lost_id, found_id)
);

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
      and (status in ('verified', 'locked') or attempts > 0)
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

create or replace function public.record_ownership_attempt(
  p_lost_id uuid,
  p_found_id uuid,
  p_claimant_id uuid,
  p_passed boolean
)
returns table (attempts integer, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_attempts integer;
  v_status text;
begin
  select ov.attempts, ov.status
  into v_attempts, v_status
  from ownership_verifications ov
  where ov.lost_id = p_lost_id
    and ov.found_id = p_found_id
    and ov.claimant_id = p_claimant_id
  for update;

  if not found then
    raise exception 'Verification challenge not found';
  end if;

  if v_status = 'verified' or v_status = 'locked' then
    return query select v_attempts, v_status;
    return;
  end if;

  v_attempts := v_attempts + 1;
  v_status := case
    when p_passed then 'verified'
    when v_attempts >= 3 then 'locked'
    else 'pending'
  end;

  update ownership_verifications ov
  set attempts = v_attempts, status = v_status
  where ov.lost_id = p_lost_id
    and ov.found_id = p_found_id
    and ov.claimant_id = p_claimant_id;

  return query select v_attempts, v_status;
end;
$$;

revoke all on function public.record_ownership_attempt(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.record_ownership_attempt(uuid, uuid, uuid, boolean)
  to service_role;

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
