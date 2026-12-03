-- Run in Supabase SQL Editor after ownership-verification.sql and handover-workflow.sql.

create table if not exists public.user_notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references auth.users(id) on delete cascade,
  notification_type text not null check (notification_type in (
    'new_match',
    'verification_needed',
    'claim_update',
    'handover_proposal',
    'handover_reminder',
    'handover_completed',
    'dispute_decision'
  )),
  title text not null,
  body text not null,
  lost_id uuid references public.lost_items(id) on delete set null,
  found_id uuid references public.found_items(id) on delete set null,
  dispute_id uuid,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (recipient_id, dedupe_key)
);

create index if not exists user_notifications_recipient_created_idx
  on public.user_notifications (recipient_id, created_at desc);

alter table public.user_notifications enable row level security;
revoke all on public.user_notifications from public, anon, authenticated;
grant select, update on public.user_notifications to authenticated;
revoke update on public.user_notifications from authenticated;
grant update (read_at) on public.user_notifications to authenticated;

drop policy if exists user_notifications_read_own on public.user_notifications;
create policy user_notifications_read_own on public.user_notifications
  for select to authenticated
  using (recipient_id = auth.uid());

drop policy if exists user_notifications_update_own on public.user_notifications;
create policy user_notifications_update_own on public.user_notifications
  for update to authenticated
  using (recipient_id = auth.uid())
  with check (recipient_id = auth.uid());

create or replace function public.list_user_notifications(p_limit integer default 20)
returns table (
  id uuid,
  notification_type text,
  title text,
  body text,
  lost_id uuid,
  found_id uuid,
  dispute_id uuid,
  created_at timestamptz,
  read_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required';
  end if;

  insert into public.user_notifications (
    recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
  )
  select participant.user_id,
         'handover_reminder',
         'Handover coming up',
         'Your handover at ' || h.location || ' is scheduled for ' ||
           to_char(h.handover_date, 'Mon FMDD, YYYY') || ' at ' ||
           to_char(h.handover_time, 'FMHH12:MI AM') || '.',
         h.lost_id,
         h.found_id,
         'handover-reminder:' || h.lost_id::text || ':' || h.found_id::text ||
           ':' || h.handover_date::text
  from public.item_handovers h
  join public.lost_items li on li.id = h.lost_id
  join public.found_items fi on fi.id = h.found_id
  cross join lateral (
    values (li.user_id), (fi.user_id)
  ) as participant(user_id)
  where h.status = 'accepted'
    and (h.handover_date + h.handover_time)
      between localtimestamp and localtimestamp + interval '24 hours'
    and participant.user_id = auth.uid()
  on conflict (recipient_id, dedupe_key) do nothing;

  return query
  select n.id, n.notification_type, n.title, n.body,
         n.lost_id, n.found_id, n.dispute_id, n.created_at, n.read_at
  from public.user_notifications n
  where n.recipient_id = auth.uid()
  order by n.created_at desc
  limit greatest(1, least(coalesce(p_limit, 20), 100));
end;
$$;

create or replace function public.mark_notification_read(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required';
  end if;

  update public.user_notifications
  set read_at = coalesce(read_at, now())
  where id = p_notification_id
    and recipient_id = auth.uid();

  if not found then
    raise exception 'Notification not found';
  end if;
end;
$$;

create or replace function public.mark_all_notifications_read()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication is required';
  end if;

  update public.user_notifications
  set read_at = now()
  where recipient_id = auth.uid()
    and read_at is null;
  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

-- This entry point is reserved for trusted backend workflows such as dispute resolution.
create or replace function public.notify_dispute_decision(
  p_recipient_id uuid,
  p_dispute_id uuid,
  p_title text,
  p_body text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_recipient_id is null or p_dispute_id is null
     or nullif(trim(p_title), '') is null
     or nullif(trim(p_body), '') is null then
    raise exception 'A notification title and message are required';
  end if;

  insert into public.user_notifications (
    recipient_id, notification_type, title, body, dispute_id, dedupe_key
  )
  values (
    p_recipient_id,
    'dispute_decision',
    left(trim(p_title), 120),
    left(trim(p_body), 1000),
    p_dispute_id,
    'dispute-decision:' || p_dispute_id::text
  )
  on conflict (recipient_id, dedupe_key) do nothing;
end;
$$;

create or replace function public.notify_new_match()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_item_description text;
begin
  select coalesce(
    nullif(trim(fi.description), ''),
    nullif(trim(li.description), ''),
    'an item'
  )
  into v_item_description
  from public.lost_items li
  join public.found_items fi on fi.id = new.found_id
  where li.id = new.lost_id;

  if not found then
    return new;
  end if;

  insert into public.user_notifications (
    recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
  )
  select participant.user_id,
         'new_match',
         'A possible match was found',
         'We found a possible match for "' || left(v_item_description, 80) ||
           '". Review the details to verify it.',
         new.lost_id,
         new.found_id,
         'new-match:' || new.lost_id::text || ':' || new.found_id::text
  from (
    select li.user_id
    from public.lost_items li
    where li.id = new.lost_id
    union
    select fi.user_id
    from public.found_items fi
    where fi.id = new.found_id
  ) as participant
  on conflict (recipient_id, dedupe_key) do nothing;

  insert into public.user_notifications (
    recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
  )
  select li.user_id,
         'verification_needed',
         'Ownership verification needed',
         'Review the possible match for "' || left(v_item_description, 80) ||
           '" and start ownership verification if it is yours.',
         new.lost_id,
         new.found_id,
         'verification-request:' || new.lost_id::text || ':' || new.found_id::text
  from public.lost_items li
  where li.id = new.lost_id
  on conflict (recipient_id, dedupe_key) do nothing;

  return new;
end;
$$;

drop trigger if exists user_notifications_new_match on public.score_comparison;
create trigger user_notifications_new_match
  after insert on public.score_comparison
  for each row execute function public.notify_new_match();

create or replace function public.notify_ownership_verification_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_finder_id uuid;
  v_description text;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;

  select li.user_id,
         fi.user_id,
         coalesce(nullif(trim(li.description), ''), 'your item')
  into v_owner_id, v_finder_id, v_description
  from public.lost_items li
  join public.found_items fi on fi.id = new.found_id
  where li.id = new.lost_id;

  if not found then
    return new;
  end if;

  if new.status = 'awaiting_finder' then
    insert into public.user_notifications (
      recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
    )
    values
      (
        v_finder_id, 'verification_needed', 'Ownership verification needed',
        'A claimant has submitted answers for "' || left(v_description, 80) ||
          '". Review the claim and decide whether to approve it.',
        new.lost_id, new.found_id,
        'verification-needed:' || new.lost_id::text || ':' || new.found_id::text
      ),
      (
        new.claimant_id, 'claim_update', 'Claim submitted',
        'Your answers for "' || left(v_description, 80) ||
          '" were sent to the finder for review.',
        new.lost_id, new.found_id,
        'claim-submitted:' || new.lost_id::text || ':' || new.found_id::text
      )
    on conflict (recipient_id, dedupe_key) do nothing;
  elsif new.status in ('verified', 'rejected') then
    insert into public.user_notifications (
      recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
    )
    values (
      new.claimant_id,
      'claim_update',
      case when new.status = 'verified' then 'Claim approved' else 'Claim rejected' end,
      case when new.status = 'verified'
        then 'The finder verified your ownership of "' || left(v_description, 80) || '".'
        else 'The finder could not verify your claim for "' || left(v_description, 80) || '".'
      end,
      new.lost_id,
      new.found_id,
      'claim-' || new.status || ':' || new.lost_id::text || ':' || new.found_id::text
    )
    on conflict (recipient_id, dedupe_key) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists user_notifications_ownership_change on public.ownership_verifications;
create trigger user_notifications_ownership_change
  after update of status on public.ownership_verifications
  for each row execute function public.notify_ownership_verification_change();

create or replace function public.notify_handover_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_owner_id uuid;
  v_finder_id uuid;
  v_description text;
  v_recipient_id uuid;
  v_title text;
  v_body text;
  v_type text;
  v_key text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;

  select li.user_id,
         fi.user_id,
         coalesce(nullif(trim(fi.description), ''), nullif(trim(li.description), ''), 'the item')
  into v_owner_id, v_finder_id, v_description
  from public.lost_items li
  join public.found_items fi on fi.id = new.found_id
  where li.id = new.lost_id;

  if not found then
    return new;
  end if;

  if new.status = 'proposed' then
    v_recipient_id := case
      when new.proposer_id = v_owner_id then v_finder_id
      else v_owner_id
    end;
    v_type := 'handover_proposal';
    v_title := 'Handover proposed';
    v_body := 'A handover for "' || left(v_description, 80) ||
      '" was proposed at ' || new.location || ' on ' ||
      to_char(new.handover_date, 'Mon FMDD, YYYY') || ' at ' ||
      to_char(new.handover_time, 'FMHH12:MI AM') || '.';
    v_key := 'handover-proposal:' || new.lost_id::text || ':' || new.found_id::text ||
      ':' || new.updated_at::text;
  elsif new.status = 'accepted' or new.status = 'declined' then
    v_recipient_id := new.proposer_id;
    v_type := 'handover_proposal';
    v_title := case when new.status = 'accepted' then 'Handover accepted' else 'Handover declined' end;
    v_body := case when new.status = 'accepted'
      then 'The handover for "' || left(v_description, 80) || '" was accepted.'
      else 'The handover for "' || left(v_description, 80) || '" was declined.'
    end;
    v_key := 'handover-' || new.status || ':' || new.lost_id::text || ':' || new.found_id::text ||
      ':' || new.updated_at::text;
  elsif new.status = 'completed' then
    insert into public.user_notifications (
      recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
    )
    values
      (
        v_owner_id, 'handover_completed', 'Item returned',
        'The handover is complete. "' || left(v_description, 80) ||
          '" is marked returned and this case is closed.',
        new.lost_id, new.found_id,
        'handover-completed:' || new.lost_id::text || ':' || new.found_id::text
      ),
      (
        v_finder_id, 'handover_completed', 'Item returned',
        'The handover is complete. "' || left(v_description, 80) ||
          '" is marked returned and this case is closed.',
        new.lost_id, new.found_id,
        'handover-completed:' || new.lost_id::text || ':' || new.found_id::text
      )
    on conflict (recipient_id, dedupe_key) do nothing;
    return new;
  else
    return new;
  end if;

  insert into public.user_notifications (
    recipient_id, notification_type, title, body, lost_id, found_id, dedupe_key
  )
  values (
    v_recipient_id, v_type, v_title, v_body, new.lost_id, new.found_id, v_key
  )
  on conflict (recipient_id, dedupe_key) do nothing;

  return new;
end;
$$;

drop trigger if exists user_notifications_handover_change on public.item_handovers;
create trigger user_notifications_handover_change
  after insert or update on public.item_handovers
  for each row execute function public.notify_handover_change();

revoke all on function public.list_user_notifications(integer) from public, anon;
revoke all on function public.mark_notification_read(uuid) from public, anon;
revoke all on function public.mark_all_notifications_read() from public, anon;
revoke all on function public.notify_dispute_decision(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.notify_new_match() from public, anon, authenticated;
revoke all on function public.notify_ownership_verification_change() from public, anon, authenticated;
revoke all on function public.notify_handover_change() from public, anon, authenticated;

grant execute on function public.list_user_notifications(integer) to authenticated;
grant execute on function public.mark_notification_read(uuid) to authenticated;
grant execute on function public.mark_all_notifications_read() to authenticated;
grant execute on function public.notify_dispute_decision(uuid, uuid, text, text) to service_role;
