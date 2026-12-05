-- Run once after the existing schema when switching from SigLIP (768) to CLIP (512).
create table if not exists matching_settings (
  singleton boolean primary key default true check (singleton),
  cosine_threshold real not null default 0.30
    check (cosine_threshold >= 0 and cosine_threshold <= 1)
);

insert into matching_settings (singleton, cosine_threshold)
values (true, 0.30)
on conflict (singleton) do nothing;

update matching_settings
set cosine_threshold = round(cosine_threshold::numeric, 2)::real;

alter table lost_embeddings
  alter column image_embedding type extensions.vector(512) using null,
  alter column text_embedding type extensions.vector(512) using null;

alter table found_embeddings
  alter column image_embedding type extensions.vector(512) using null,
  alter column text_embedding type extensions.vector(512) using null;

create or replace function refresh_item_matches(p_type text, p_item_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_threshold real;
  v_embedding extensions.vector(512);
begin
  select cosine_threshold into v_threshold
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
    select
      lost_id,
      found_id,
      exp(logit - max_logit) as weight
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

do $$
declare
  v_found_id uuid;
begin
  delete from public.score_comparison;

  select found_id into v_found_id
  from found_embeddings
  where image_embedding is not null
  limit 1;

  if v_found_id is not null then
    perform refresh_item_matches('found', v_found_id);
  end if;
end;
$$;
