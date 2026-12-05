-- Run once in: Supabase dashboard -> SQL Editor -> New query -> paste -> Run
-- Run it AFTER your main schema.

-- 1) Keep the signup trigger aligned with the profiles table in the main schema.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, full_name)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'Campus user'
    )
  );
  return new;
end $$;

-- 2) Owners must be able to see the found item that matched them, and finders must be able to see
--    the lost item of the person claiming it. Security definer helpers avoid policy loops.
create or replace function can_see_found(p_found uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from score_comparison s join lost_items l on l.id = s.lost_id
    where s.found_id = p_found and l.user_id = auth.uid()
  )
$$;

create or replace function can_see_lost(p_lost uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from score_comparison s join found_items f on f.id = s.found_id
    where s.lost_id = p_lost and f.user_id = auth.uid()
  )
$$;

create policy found_select_matched on found_items for select to authenticated
  using (can_see_found(id));
create policy lost_select_matched on lost_items for select to authenticated
  using (can_see_lost(id));

-- 3) Photo bucket (private, shown through signed links) and its rules.
insert into storage.buckets (id, name, public) values ('report-images', 'report-images', false)
on conflict (id) do nothing;

create policy report_images_read on storage.objects for select to authenticated
  using (bucket_id = 'report-images');
create policy report_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'report-images' and (storage.foldername(name))[1] = auth.uid()::text);

-- 4) Live chat.
alter publication supabase_realtime add table messages;

-- 5) Configurable relative-confidence threshold for cross-modal matching.
create table if not exists matching_settings (
  singleton boolean primary key default true check (singleton),
  cosine_threshold real not null default 0.30 check (cosine_threshold >= 0 and cosine_threshold <= 1)
);

insert into matching_settings (singleton, cosine_threshold)
values (true, 0.30)
on conflict (singleton) do nothing;

update matching_settings
set cosine_threshold = round(cosine_threshold::numeric, 2)::real;

alter table matching_settings enable row level security;
revoke all on matching_settings from public, anon, authenticated;

-- Called only by the embed-item Edge Function using its service-role client.
create or replace function refresh_item_matches(p_type text, p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_threshold real;
  v_embedding extensions.vector(512);
begin
  select cosine_threshold
  into v_threshold
  from matching_settings
  where singleton = true;

  if v_threshold is null then
    raise exception 'Matching threshold is not configured';
  end if;

  if p_type = 'found' then
    select image_embedding into v_embedding
    from found_embeddings
    where found_id = p_item_id;

    if v_embedding is null then
      raise exception 'Found item has no image embedding';
    end if;

    delete from score_comparison
    where exists (
      select 1
      from lost_embeddings le
      where le.lost_id = score_comparison.lost_id
    );
  elsif p_type = 'lost' then
    select text_embedding into v_embedding
    from lost_embeddings
    where lost_id = p_item_id;

    if v_embedding is null then
      raise exception 'Lost item has no text embedding';
    end if;

    delete from score_comparison
    where lost_id = p_item_id;
  else
    raise exception 'Unsupported item type: %', p_type;
  end if;

  with candidate_logits as (
    select
      le.lost_id,
      fe.found_id,
      100.0::double precision *
        (1.0::double precision - (le.text_embedding <=> fe.image_embedding)) as logit
    from lost_embeddings le
    join lost_items li on li.id = le.lost_id and li.status = 'open'
    join found_embeddings fe on fe.image_embedding is not null
    join found_items fi on fi.id = fe.found_id and fi.status = 'open'
    where p_type = 'found' or le.lost_id = p_item_id
  ),
  centered_logits as (
    select
      lost_id,
      found_id,
      logit,
      max(logit) over (partition by lost_id) as max_logit
    from candidate_logits
  ),
  candidate_weights as (
    select lost_id, found_id, exp(logit - max_logit) as weight
    from centered_logits
  ),
  candidate_probabilities as (
    select
      lost_id,
      found_id,
      weight / sum(weight) over (partition by lost_id) as score
    from candidate_weights
  )
  insert into score_comparison (lost_id, found_id, score)
  select lost_id, found_id, score::real
  from candidate_probabilities
  where score > v_threshold
  on conflict (lost_id, found_id) do update
    set score = excluded.score, created_at = now();
end;
$$;

revoke all on function refresh_item_matches(text, uuid) from public, anon, authenticated;
grant execute on function refresh_item_matches(text, uuid) to service_role;
