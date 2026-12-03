-- Run in Supabase SQL Editor after admin-dashboard.sql,
-- ownership-verification.sql, handover-workflow.sql, and notification-service.sql.

create table if not exists public.disputes (
  id uuid primary key default gen_random_uuid(),
  lost_id uuid not null references public.lost_items(id) on delete cascade,
  found_id uuid not null references public.found_items(id) on delete cascade,
  raised_by uuid not null references auth.users(id) on delete cascade,
  reason text not null check (reason in (
    'ownership',
    'handover',
    'item_condition',
    'conduct',
    'other'
  )),
  description text not null check (char_length(trim(description)) between 10 and 2000),
  evidence_path text,
  status text not null default 'open'
    check (status in ('open', 'under_review', 'resolved')),
  resolution text check (resolution in (
    'claim_approved',
    'claim_rejected',
    'closed_without_action'
  )),
  admin_notes text check (admin_notes is null or char_length(admin_notes) <= 2000),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (status = 'resolved' and resolution is not null and resolved_at is not null)
    or (status <> 'resolved' and resolution is null and resolved_at is null)
  )
);

create unique index if not exists disputes_one_active_case_per_match
  on public.disputes (lost_id, found_id)
  where status <> 'resolved';
create index if not exists disputes_status_created_idx
  on public.disputes (status, created_at desc);

create table if not exists public.dispute_updates (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  author_id uuid references auth.users(id) on delete set null,
  author_name text not null,
  author_role text not null check (author_role in ('student', 'admin', 'system')),
  update_type text not null check (update_type in (
    'submitted',
    'information_requested',
    'response',
    'decision'
  )),
  message text not null check (char_length(trim(message)) between 1 and 2000),
  created_at timestamptz not null default now()
);

create index if not exists dispute_updates_case_created_idx
  on public.dispute_updates (dispute_id, created_at);

alter table public.disputes enable row level security;
alter table public.dispute_updates enable row level security;
revoke all on public.disputes, public.dispute_updates from public, anon, authenticated;
grant select on public.disputes, public.dispute_updates to authenticated;

drop policy if exists disputes_participant_or_admin_read on public.disputes;
create policy disputes_participant_or_admin_read on public.disputes
  for select to authenticated
  using (
    public.can_access_admin_dashboard()
    or exists (
      select 1 from public.lost_items li
      where li.id = lost_id and li.user_id = auth.uid()
    )
    or exists (
      select 1 from public.found_items fi
      where fi.id = found_id and fi.user_id = auth.uid()
    )
  );

drop policy if exists dispute_updates_participant_or_admin_read on public.dispute_updates;
create policy dispute_updates_participant_or_admin_read on public.dispute_updates
  for select to authenticated
  using (
    public.can_access_admin_dashboard()
    or exists (
      select 1
      from public.disputes d
      join public.lost_items li on li.id = d.lost_id
      join public.found_items fi on fi.id = d.found_id
      where d.id = dispute_updates.dispute_id
        and auth.uid() in (li.user_id, fi.user_id)
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'dispute-evidence',
  'dispute-evidence',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists dispute_evidence_upload_own on storage.objects;
create policy dispute_evidence_upload_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'dispute-evidence'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists dispute_evidence_read_authorized on storage.objects;
create policy dispute_evidence_read_authorized on storage.objects
  for select to authenticated
  using (
    bucket_id = 'dispute-evidence'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from public.disputes d
        join public.lost_items li on li.id = d.lost_id
        join public.found_items fi on fi.id = d.found_id
        where d.evidence_path = name
          and (
            auth.uid() in (li.user_id, fi.user_id)
            or public.can_access_admin_dashboard()
          )
      )
    )
  );

create or replace function public.create_dispute(
  p_dispute_id uuid,
  p_lost_id uuid,
  p_found_id uuid,
  p_reason text,
  p_description text,
  p_evidence_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to raise a dispute';
  end if;
  if p_dispute_id is null or p_reason is null or p_reason not in (
    'ownership', 'handover', 'item_condition', 'conduct', 'other'
  ) then
    raise exception 'Choose a valid dispute reason';
  end if;
  if char_length(trim(coalesce(p_description, ''))) not between 10 and 2000 then
    raise exception 'Dispute details must be between 10 and 2000 characters';
  end if;
  if p_evidence_path is not null
     and p_evidence_path not like auth.uid()::text || '/' || p_dispute_id::text || '/%' then
    raise exception 'Evidence path does not belong to this dispute';
  end if;
  if not exists (
    select 1
    from public.lost_items li
    join public.found_items fi on fi.id = p_found_id
    where li.id = p_lost_id
      and auth.uid() in (li.user_id, fi.user_id)
  ) then
    raise exception 'Only a participant in this match can raise a dispute';
  end if;
  if exists (
    select 1 from public.disputes d
    where d.lost_id = p_lost_id
      and d.found_id = p_found_id
      and d.status <> 'resolved'
  ) then
    raise exception 'There is already an open dispute for this match';
  end if;

  select coalesce(nullif(trim(full_name), ''), 'Campus user')
  into v_name from public.profiles where id = auth.uid();

  insert into public.disputes (
    id, lost_id, found_id, raised_by, reason, description, evidence_path
  )
  values (
    p_dispute_id, p_lost_id, p_found_id, auth.uid(), p_reason,
    trim(p_description), p_evidence_path
  );

  insert into public.dispute_updates (
    dispute_id, author_id, author_name, author_role, update_type, message
  )
  values (
    p_dispute_id, auth.uid(), coalesce(v_name, 'Campus user'), 'student',
    'submitted', trim(p_description)
  );

  return p_dispute_id;
end;
$$;

create or replace function public.respond_to_dispute(
  p_dispute_id uuid,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_dispute public.disputes%rowtype;
  v_name text;
begin
  if auth.uid() is null then
    raise exception 'Sign in to respond to this dispute';
  end if;
  if char_length(trim(coalesce(p_message, ''))) not between 1 and 2000 then
    raise exception 'Your response must be between 1 and 2000 characters';
  end if;

  select d.* into v_dispute
  from public.disputes d
  join public.lost_items li on li.id = d.lost_id
  join public.found_items fi on fi.id = d.found_id
  where d.id = p_dispute_id
    and auth.uid() in (li.user_id, fi.user_id)
    and d.status <> 'resolved'
  for update of d;
  if not found then
    raise exception 'No open dispute found for your account';
  end if;

  select coalesce(nullif(trim(full_name), ''), 'Campus user')
  into v_name from public.profiles where id = auth.uid();

  insert into public.dispute_updates (
    dispute_id, author_id, author_name, author_role, update_type, message
  )
  values (
    p_dispute_id, auth.uid(), coalesce(v_name, 'Campus user'), 'student',
    'response', trim(p_message)
  );
  update public.disputes set updated_at = now() where id = p_dispute_id;
end;
$$;

create or replace function public.admin_update_dispute(
  p_dispute_id uuid,
  p_action text,
  p_admin_notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_dispute public.disputes%rowtype;
  v_name text;
  v_message text;
  v_resolution text;
begin
  if not public.can_access_admin_dashboard() then
    raise exception 'Administrator access is required';
  end if;
  if p_action is null or p_action not in (
    'request_information', 'approve_claim', 'reject_claim', 'close_without_action'
  ) then
    raise exception 'Choose a valid dispute action';
  end if;
  if char_length(coalesce(p_admin_notes, '')) > 2000 then
    raise exception 'Admin notes must be 2000 characters or fewer';
  end if;
  if p_action = 'request_information'
     and char_length(trim(coalesce(p_admin_notes, ''))) = 0 then
    raise exception 'Add a message explaining what information is needed';
  end if;

  select * into v_dispute
  from public.disputes
  where id = p_dispute_id and status <> 'resolved'
  for update;
  if not found then
    raise exception 'No open dispute found';
  end if;

  select coalesce(nullif(trim(full_name), ''), 'Campus administrator')
  into v_name from public.profiles where id = auth.uid();

  if p_action = 'request_information' then
    v_message := trim(p_admin_notes);
    update public.disputes
    set status = 'under_review',
        admin_notes = nullif(trim(p_admin_notes), ''),
        updated_at = now()
    where id = p_dispute_id;
    insert into public.dispute_updates (
      dispute_id, author_id, author_name, author_role, update_type, message
    )
    values (
      p_dispute_id, auth.uid(), coalesce(v_name, 'Campus administrator'),
      'admin', 'information_requested', v_message
    );
    return;
  end if;

  if p_action in ('approve_claim', 'reject_claim') then
    update public.ownership_verifications ov
    set status = case when p_action = 'approve_claim' then 'verified' else 'rejected' end,
        decision_note = case when p_action = 'approve_claim'
          then null else nullif(trim(p_admin_notes), '') end,
        reviewed_at = now()
    where ov.lost_id = v_dispute.lost_id
      and ov.found_id = v_dispute.found_id
      and ov.status in ('pending', 'awaiting_finder', 'verified', 'rejected', 'locked');

    if not found then
      raise exception 'No ownership claim is available to decide for this match';
    end if;

    if p_action = 'approve_claim' then
      delete from public.dismissed_matches
      where lost_id = v_dispute.lost_id and found_id = v_dispute.found_id;
      v_resolution := 'claim_approved';
      v_message := 'Admin approved the ownership claim.';
    else
      insert into public.dismissed_matches (lost_id, found_id, closed_by, reason)
      values (v_dispute.lost_id, v_dispute.found_id, auth.uid(), 'claim_rejected')
      on conflict (lost_id, found_id) do update
        set closed_by = excluded.closed_by,
            reason = excluded.reason;
      v_resolution := 'claim_rejected';
      v_message := 'Admin rejected the ownership claim.';
    end if;
  else
    v_resolution := 'closed_without_action';
    v_message := 'Admin closed this dispute without changing the ownership claim.';
  end if;

  if nullif(trim(p_admin_notes), '') is not null then
    v_message := v_message || E'\n\nAdmin notes: ' || trim(p_admin_notes);
  end if;

  update public.disputes
  set status = 'resolved',
      resolution = v_resolution,
      admin_notes = nullif(trim(p_admin_notes), ''),
      resolved_by = auth.uid(),
      resolved_at = now(),
      updated_at = now()
  where id = p_dispute_id;

  insert into public.dispute_updates (
    dispute_id, author_id, author_name, author_role, update_type, message
  )
  values (
    p_dispute_id, auth.uid(), coalesce(v_name, 'Campus administrator'),
    'admin', 'decision', v_message
  );
end;
$$;

create or replace function public.admin_get_dispute_context(p_dispute_id uuid)
returns table (
  match_score double precision,
  verification_status text,
  verification_attempts integer,
  messages jsonb,
  handover_history jsonb
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lost_id uuid;
  v_found_id uuid;
begin
  if not public.can_access_admin_dashboard() then
    raise exception 'Administrator access is required';
  end if;

  select d.lost_id, d.found_id into v_lost_id, v_found_id
  from public.disputes d
  where d.id = p_dispute_id;
  if not found then
    raise exception 'Dispute case not found';
  end if;

  return query
  select
    (select sc.score::double precision from public.score_comparison sc
      where sc.lost_id = v_lost_id and sc.found_id = v_found_id),
    (select ov.status from public.ownership_verifications ov
      where ov.lost_id = v_lost_id and ov.found_id = v_found_id),
    (select ov.attempts from public.ownership_verifications ov
      where ov.lost_id = v_lost_id and ov.found_id = v_found_id),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'sender_id', m.sender_id,
        'content', m.content,
        'created_at', m.created_at
      ) order by m.created_at)
      from public.messages m
      where m.lost_id = v_lost_id and m.found_id = v_found_id
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'location', h.location,
        'handover_date', h.handover_date,
        'handover_time', h.handover_time,
        'status', h.status,
        'created_at', h.created_at,
        'updated_at', h.updated_at
      ) order by h.created_at)
      from public.item_handovers h
      where h.lost_id = v_lost_id and h.found_id = v_found_id
    ), '[]'::jsonb);
end;
$$;

create or replace function public.notify_dispute_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lost_id uuid;
  v_found_id uuid;
  v_raised_by uuid;
  v_title text;
begin
  select d.lost_id, d.found_id, d.raised_by
  into v_lost_id, v_found_id, v_raised_by
  from public.disputes d
  where d.id = new.dispute_id;

  if not found then
    return new;
  end if;

  if new.update_type in ('submitted', 'response') then
    v_title := case when new.update_type = 'submitted'
      then 'New dispute case' else 'Student responded to a dispute' end;
    insert into public.user_notifications (
      recipient_id, notification_type, title, body, lost_id, found_id, dispute_id, dedupe_key
    )
    select p.id,
           'dispute_decision',
           v_title,
           left(new.message, 1000),
           v_lost_id,
           v_found_id,
           new.dispute_id,
           'dispute-update:' || new.id::text
    from public.profiles p
    where p.role in ('admin', 'superadmin')
      and p.id <> coalesce(new.author_id, '00000000-0000-0000-0000-000000000000'::uuid)
    on conflict (recipient_id, dedupe_key) do nothing;
  elsif new.update_type in ('information_requested', 'decision') then
    v_title := case when new.update_type = 'decision'
      then 'Dispute decision' else 'More information requested' end;
    insert into public.user_notifications (
      recipient_id, notification_type, title, body, lost_id, found_id, dispute_id, dedupe_key
    )
    select participant.user_id,
           'dispute_decision',
           v_title,
           left(new.message, 1000),
           v_lost_id,
           v_found_id,
           new.dispute_id,
           'dispute-update:' || new.id::text
    from (
      select li.user_id from public.lost_items li where li.id = v_lost_id
      union
      select fi.user_id from public.found_items fi where fi.id = v_found_id
    ) participant
    where participant.user_id <> coalesce(new.author_id, '00000000-0000-0000-0000-000000000000'::uuid)
    on conflict (recipient_id, dedupe_key) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists dispute_updates_notify on public.dispute_updates;
create trigger dispute_updates_notify
  after insert on public.dispute_updates
  for each row execute function public.notify_dispute_update();

revoke all on function public.create_dispute(uuid, uuid, uuid, text, text, text)
  from public, anon;
revoke all on function public.respond_to_dispute(uuid, text) from public, anon;
revoke all on function public.admin_update_dispute(uuid, text, text) from public, anon;
revoke all on function public.admin_get_dispute_context(uuid) from public, anon;
revoke all on function public.notify_dispute_update() from public, anon, authenticated;
grant execute on function public.create_dispute(uuid, uuid, uuid, text, text, text)
  to authenticated;
grant execute on function public.respond_to_dispute(uuid, text) to authenticated;
grant execute on function public.admin_update_dispute(uuid, text, text) to authenticated;
grant execute on function public.admin_get_dispute_context(uuid) to authenticated;
