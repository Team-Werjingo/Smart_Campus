-- Run in Supabase SQL Editor after ownership-verification.sql.
-- Handover actions are exposed through participant-checked RPC functions only.

create table if not exists public.item_handovers (
  lost_id uuid not null references public.lost_items(id) on delete cascade,
  found_id uuid not null references public.found_items(id) on delete cascade,
  proposer_id uuid not null references auth.users(id),
  location text not null check (
    location in ('Student Affairs Office', 'Library entrance', 'Cafeteria')
  ),
  handover_date date not null,
  handover_time time not null,
  status text not null default 'proposed'
    check (status in ('proposed', 'accepted', 'declined', 'completed')),
  owner_confirmed_at timestamptz,
  finder_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (lost_id, found_id)
);

-- Normalize outstanding proposals created by older versions: the finder proposes,
-- then the owner responds.
update public.item_handovers h
set proposer_id = fi.user_id,
    updated_at = now()
from public.found_items fi
where fi.id = h.found_id
  and h.status = 'proposed'
  and h.proposer_id <> fi.user_id;

alter table public.item_handovers enable row level security;
revoke all on public.item_handovers from public, anon, authenticated;

create table if not exists public.handover_feedback (
  lost_id uuid not null,
  found_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  comment text check (comment is null or char_length(comment) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (lost_id, found_id, user_id),
  foreign key (lost_id, found_id)
    references public.item_handovers(lost_id, found_id) on delete cascade
);

alter table public.handover_feedback enable row level security;
revoke all on public.handover_feedback from public, anon, authenticated;

create or replace function public.set_found_item_verification_hint(
  p_found_id uuid,
  p_hint text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if char_length(trim(coalesce(p_hint, ''))) not between 10 and 500 then
    raise exception 'Private clue must be between 10 and 500 characters';
  end if;

  if not exists (
    select 1
    from public.found_items fi
    where fi.id = p_found_id
      and fi.user_id = auth.uid()
      and fi.status = 'open'
      and fi.kept_with = 'finder'
  ) then
    raise exception 'Private clues can only be changed on your open found reports';
  end if;

  if exists (
    select 1
    from public.item_handovers h
    where h.found_id = p_found_id
      and h.status = 'completed'
  ) then
    raise exception 'This handover is complete; the private clue can no longer be changed';
  end if;

  if exists (
    select 1
    from public.ownership_verifications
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

create or replace function public.get_item_handover(
  p_lost_id uuid,
  p_found_id uuid
)
returns table (
  lost_id uuid,
  found_id uuid,
  proposer_id uuid,
  location text,
  handover_date date,
  handover_time time,
  status text,
  owner_confirmed_at timestamptz,
  finder_confirmed_at timestamptz,
  my_rating smallint,
  my_comment text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select h.lost_id,
         h.found_id,
         h.proposer_id,
         h.location,
         h.handover_date,
         h.handover_time,
         h.status,
         h.owner_confirmed_at,
         h.finder_confirmed_at,
         f.rating,
         f.comment,
         h.created_at
  from public.item_handovers h
  join public.lost_items li on li.id = h.lost_id
  join public.found_items fi on fi.id = h.found_id
  join public.ownership_verifications ov
    on ov.lost_id = h.lost_id
   and ov.found_id = h.found_id
   and ov.status = 'verified'
  left join public.handover_feedback f
    on f.lost_id = h.lost_id
   and f.found_id = h.found_id
   and f.user_id = auth.uid()
  where h.lost_id = p_lost_id
    and h.found_id = p_found_id
    and auth.uid() in (li.user_id, fi.user_id)
$$;

create or replace function public.list_handover_notifications()
returns table (
  lost_id uuid,
  found_id uuid,
  notification text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select h.lost_id,
         h.found_id,
         case
           when h.status = 'proposed' and h.proposer_id <> auth.uid()
             then 'The finder proposed a handover for "' ||
               left(coalesce(nullif(trim(fi.description), ''), nullif(trim(li.description), ''), 'item'), 50) ||
               '". Review the location and time.'
           when h.status = 'accepted'
                and li.user_id = auth.uid()
                and h.finder_confirmed_at is not null
                and h.owner_confirmed_at is null
             then 'The finder confirmed "' ||
               left(coalesce(nullif(trim(fi.description), ''), nullif(trim(li.description), ''), 'the item'), 50) ||
               '". Confirm that you received it.'
           when h.status = 'accepted'
                and fi.user_id = auth.uid()
                and h.owner_confirmed_at is not null
                and h.finder_confirmed_at is null
             then 'The owner confirmed receiving "' ||
               left(coalesce(nullif(trim(li.description), ''), nullif(trim(fi.description), ''), 'the item'), 50) ||
               '". Confirm that you handed it over.'
           when h.status = 'accepted'
                and h.proposer_id = auth.uid()
             then 'The owner accepted your handover proposal for "' ||
               left(coalesce(nullif(trim(fi.description), ''), nullif(trim(li.description), ''), 'item'), 50) ||
               '".'
           when h.status = 'declined' and h.proposer_id = auth.uid()
             then 'The owner declined your proposal for "' ||
               left(coalesce(nullif(trim(fi.description), ''), nullif(trim(li.description), ''), 'item'), 50) ||
               '". You can suggest another time.'
         end,
         h.updated_at
  from public.item_handovers h
  join public.lost_items li on li.id = h.lost_id
  join public.found_items fi on fi.id = h.found_id
  join public.ownership_verifications ov
    on ov.lost_id = h.lost_id
   and ov.found_id = h.found_id
   and ov.status = 'verified'
  where auth.uid() in (li.user_id, fi.user_id)
    and li.status = 'open'
    and fi.status = 'open'
    and (
      (h.status = 'proposed' and h.proposer_id <> auth.uid())
      or (
        h.status = 'accepted'
        and h.proposer_id = auth.uid()
      )
      or (h.status = 'declined' and h.proposer_id = auth.uid())
      or (
        h.status = 'accepted'
        and (
          (li.user_id = auth.uid()
            and h.finder_confirmed_at is not null
            and h.owner_confirmed_at is null)
          or
          (fi.user_id = auth.uid()
            and h.owner_confirmed_at is not null
            and h.finder_confirmed_at is null)
        )
      )
    )
  order by h.updated_at desc
$$;

create or replace function public.propose_item_handover(
  p_lost_id uuid,
  p_found_id uuid,
  p_location text,
  p_handover_date date,
  p_handover_time time
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  if p_location is null
     or p_location not in ('Student Affairs Office', 'Library entrance', 'Cafeteria') then
    raise exception 'Choose one of the listed campus handover locations';
  end if;
  if p_handover_date is null or p_handover_date < current_date then
    raise exception 'Choose a handover date today or later';
  end if;
  if p_handover_time is null then
    raise exception 'Choose a handover time';
  end if;

  if not exists (
    select 1
    from public.ownership_verifications ov
    join public.lost_items li on li.id = ov.lost_id
    join public.found_items fi on fi.id = ov.found_id
    where ov.lost_id = p_lost_id
      and ov.found_id = p_found_id
      and ov.status = 'verified'
      and li.status = 'open'
      and fi.status = 'open'
      and fi.kept_with = 'finder'
      and fi.user_id = auth.uid()
  ) then
    raise exception 'Only the finder can propose a handover for an open verified match';
  end if;

  insert into public.item_handovers (
    lost_id, found_id, proposer_id, location, handover_date, handover_time
  )
  values (
    p_lost_id, p_found_id, auth.uid(), p_location, p_handover_date, p_handover_time
  )
  on conflict (lost_id, found_id) do update
    set proposer_id = excluded.proposer_id,
        location = excluded.location,
        handover_date = excluded.handover_date,
        handover_time = excluded.handover_time,
        status = 'proposed',
        owner_confirmed_at = null,
        finder_confirmed_at = null,
        updated_at = now()
    where public.item_handovers.status <> 'completed'
  returning status into v_status;

  if v_status is null then
    raise exception 'This handover is already complete';
  end if;
  return v_status;
end;
$$;

create or replace function public.respond_to_item_handover(
  p_lost_id uuid,
  p_found_id uuid,
  p_accept boolean
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
begin
  update public.item_handovers h
  set status = case when p_accept then 'accepted' else 'declined' end,
      updated_at = now()
  from public.ownership_verifications ov,
       public.lost_items li,
       public.found_items fi
  where h.lost_id = p_lost_id
    and h.found_id = p_found_id
    and h.status = 'proposed'
    and ov.lost_id = h.lost_id
    and ov.found_id = h.found_id
    and ov.status = 'verified'
    and li.id = h.lost_id
    and fi.id = h.found_id
    and li.status = 'open'
    and fi.status = 'open'
    and li.user_id = auth.uid()
  returning h.status into v_status;

  if v_status is null then
    raise exception 'This proposal could not be updated. Confirm that you are the lost-item owner, the claim is verified, both reports are open, and the proposal is still pending.';
  end if;
  return v_status;
end;
$$;

create or replace function public.confirm_item_handover(
  p_lost_id uuid,
  p_found_id uuid
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_handover public.item_handovers%rowtype;
  v_owner_id uuid;
  v_finder_id uuid;
begin
  select li.user_id, fi.user_id
  into v_owner_id, v_finder_id
  from public.lost_items li
  join public.found_items fi on fi.id = p_found_id
  join public.ownership_verifications ov
    on ov.lost_id = li.id
   and ov.found_id = fi.id
   and ov.status = 'verified'
  where li.id = p_lost_id
    and li.status = 'open'
    and fi.status = 'open'
    and fi.kept_with = 'finder'
    and auth.uid() in (li.user_id, fi.user_id);

  if v_owner_id is null or v_finder_id is null then
    raise exception 'You are not a participant in an open verified handover';
  end if;

  select *
  into v_handover
  from public.item_handovers
  where lost_id = p_lost_id
    and found_id = p_found_id
  for update;

  if not found or v_handover.status <> 'accepted' then
    raise exception 'Both parties must accept the handover proposal before confirming completion';
  end if;

  if auth.uid() = v_owner_id then
    update public.item_handovers
    set owner_confirmed_at = coalesce(owner_confirmed_at, now()),
        updated_at = now()
    where lost_id = p_lost_id and found_id = p_found_id;
  else
    update public.item_handovers
    set finder_confirmed_at = coalesce(finder_confirmed_at, now()),
        updated_at = now()
    where lost_id = p_lost_id and found_id = p_found_id;
  end if;

  select *
  into v_handover
  from public.item_handovers
  where lost_id = p_lost_id
    and found_id = p_found_id
  for update;

  if v_handover.owner_confirmed_at is not null
     and v_handover.finder_confirmed_at is not null then
    update public.item_handovers
    set status = 'completed', updated_at = now()
    where lost_id = p_lost_id and found_id = p_found_id;

    update public.lost_items
    set status = 'returned'
    where id = p_lost_id and user_id = v_owner_id;

    update public.found_items
    set status = 'returned'
    where id = p_found_id and user_id = v_finder_id;

    return 'completed';
  end if;

  return 'accepted';
end;
$$;

create or replace function public.submit_handover_feedback(
  p_lost_id uuid,
  p_found_id uuid,
  p_rating smallint,
  p_comment text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_rating not between 1 and 5 then
    raise exception 'Choose a rating from 1 to 5';
  end if;
  if char_length(coalesce(p_comment, '')) > 1000 then
    raise exception 'Feedback comment must be 1000 characters or fewer';
  end if;

  insert into public.handover_feedback (
    lost_id, found_id, user_id, rating, comment
  )
  select p_lost_id, p_found_id, auth.uid(), p_rating, nullif(trim(p_comment), '')
  where exists (
    select 1
    from public.item_handovers h
    join public.lost_items li on li.id = h.lost_id
    join public.found_items fi on fi.id = h.found_id
    where h.lost_id = p_lost_id
      and h.found_id = p_found_id
      and h.status = 'completed'
      and auth.uid() in (li.user_id, fi.user_id)
  )
  on conflict (lost_id, found_id, user_id) do update
    set rating = excluded.rating,
        comment = excluded.comment,
        updated_at = now();

  if not found then
    raise exception 'Feedback is available only to participants after both confirm handover';
  end if;
end;
$$;

-- Lock chat after completion while preserving chat access for active verified cases.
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
      and li.status = 'open'
      and fi.status = 'open'
      and auth.uid() in (li.user_id, fi.user_id)
  )
$$;

revoke all on function public.get_item_handover(uuid, uuid) from public, anon;
revoke all on function public.list_handover_notifications() from public, anon;
revoke all on function public.propose_item_handover(uuid, uuid, text, date, time) from public, anon;
revoke all on function public.respond_to_item_handover(uuid, uuid, boolean) from public, anon;
revoke all on function public.confirm_item_handover(uuid, uuid) from public, anon;
revoke all on function public.submit_handover_feedback(uuid, uuid, smallint, text) from public, anon;
grant execute on function public.get_item_handover(uuid, uuid) to authenticated;
grant execute on function public.list_handover_notifications() to authenticated;
grant execute on function public.propose_item_handover(uuid, uuid, text, date, time) to authenticated;
grant execute on function public.respond_to_item_handover(uuid, uuid, boolean) to authenticated;
grant execute on function public.confirm_item_handover(uuid, uuid) to authenticated;
grant execute on function public.submit_handover_feedback(uuid, uuid, smallint, text) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'item_handovers'
     ) then
    alter publication supabase_realtime add table public.item_handovers;
  end if;
end;
$$;
