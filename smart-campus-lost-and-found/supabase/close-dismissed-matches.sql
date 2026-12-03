-- Run in Supabase SQL Editor after ownership-verification.sql.
-- A dismissal closes only the lost/found pair; it does not close either report globally.

create table if not exists public.dismissed_matches (
  lost_id uuid not null references public.lost_items(id) on delete cascade,
  found_id uuid not null references public.found_items(id) on delete cascade,
  closed_by uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in ('not_mine', 'claim_rejected')),
  created_at timestamptz not null default now(),
  primary key (lost_id, found_id)
);

alter table public.dismissed_matches enable row level security;
revoke all on public.dismissed_matches from public, anon, authenticated;
grant select on public.dismissed_matches to authenticated;
grant select on public.dismissed_matches to service_role;

drop policy if exists dismissed_matches_participant_select on public.dismissed_matches;
create policy dismissed_matches_participant_select on public.dismissed_matches
  for select to authenticated
  using (
    exists (
      select 1
      from public.lost_items li
      where li.id = lost_id and li.user_id = auth.uid()
    )
    or exists (
      select 1
      from public.found_items fi
      where fi.id = found_id and fi.user_id = auth.uid()
    )
  );

create or replace function public.dismiss_suggested_match(
  p_lost_id uuid,
  p_found_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.lost_items li
    join public.found_items fi on fi.id = p_found_id
    where li.id = p_lost_id
      and auth.uid() in (li.user_id, fi.user_id)
  ) then
    raise exception 'You are not a participant in this match';
  end if;

  insert into public.dismissed_matches (lost_id, found_id, closed_by, reason)
  values (p_lost_id, p_found_id, auth.uid(), 'not_mine')
  on conflict (lost_id, found_id) do nothing;

  update public.ownership_verifications
  set status = 'rejected',
      decision_note = coalesce(decision_note, 'Match closed by a participant.'),
      reviewed_at = coalesce(reviewed_at, now())
  where lost_id = p_lost_id
    and found_id = p_found_id
    and status <> 'rejected';
end;
$$;

revoke all on function public.dismiss_suggested_match(uuid, uuid) from public, anon;
grant execute on function public.dismiss_suggested_match(uuid, uuid) to authenticated;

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

  if not p_approve then
    insert into public.dismissed_matches (lost_id, found_id, closed_by, reason)
    values (p_lost_id, p_found_id, auth.uid(), 'claim_rejected')
    on conflict (lost_id, found_id) do update
      set reason = 'claim_rejected';
  end if;

  return v_status;
end;
$$;

revoke all on function public.review_ownership_claim(uuid, uuid, boolean, text)
  from public, anon;
grant execute on function public.review_ownership_claim(uuid, uuid, boolean, text)
  to authenticated;

create or replace function public.can_access_verified_match(
  p_lost_id uuid,
  p_found_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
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
      and not exists (
        select 1
        from public.dismissed_matches dm
        where dm.lost_id = ov.lost_id
          and dm.found_id = ov.found_id
      )
  )
$$;

revoke all on function public.can_access_verified_match(uuid, uuid)
  from public, anon;
grant execute on function public.can_access_verified_match(uuid, uuid)
  to authenticated, service_role;
