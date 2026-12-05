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

create or replace function public.jsonb_to_vector512(p_values jsonb)
returns extensions.vector
language sql
immutable
strict
parallel safe
set search_path = public, extensions
as $$
  select (
    '[' || string_agg(component, ',' order by ordinal) || ']'
  )::extensions.vector(512)
  from jsonb_array_elements_text(p_values) with ordinality as parts(component, ordinal)
$$;

create or replace function public.l2normalize(p_embedding extensions.vector)
returns extensions.vector
language plpgsql
immutable
strict
parallel safe
set search_path = public, extensions
as $$
begin
  return extensions.l2_normalize(p_embedding);
end;
$$;

create or replace function public."centerAndNormalize"(
  p_embedding extensions.vector,
  p_mean extensions.vector
)
returns extensions.vector
language sql
immutable
strict
parallel safe
set search_path = public, extensions
as $$
  select public.l2normalize(public.l2normalize(p_embedding) - p_mean)
$$;

create or replace function public."computeFeatures"(
  p_text_emb extensions.vector,
  p_image_emb extensions.vector,
  p_config jsonb
)
returns jsonb
language plpgsql
immutable
strict
parallel safe
set search_path = public, extensions
as $$
declare
  v_centered_text extensions.vector(512);
  v_centered_image extensions.vector(512);
begin
  v_centered_text := public."centerAndNormalize"(
    p_text_emb,
    public.jsonb_to_vector512(p_config -> 'muText')
  );
  v_centered_image := public."centerAndNormalize"(
    p_image_emb,
    public.jsonb_to_vector512(p_config -> 'muImage')
  );

  -- Add future features here by computing them and adding them to this object.
  return jsonb_build_object(
    'cosCentered',
    -(v_centered_text <#> v_centered_image)
  );
end;
$$;

create or replace function public."scorePair"(
  p_text_emb extensions.vector,
  p_image_emb extensions.vector,
  p_config jsonb
)
returns jsonb
language plpgsql
immutable
strict
parallel safe
set search_path = public, extensions
as $$
declare
  v_features jsonb;
  v_weights jsonb;
  v_feature record;
  v_z double precision;
  v_probability double precision;
begin
  v_features := public."computeFeatures"(p_text_emb, p_image_emb, p_config);
  v_weights := p_config -> 'weights';
  v_z := coalesce((v_weights ->> 'bias')::double precision, 0.0);

  for v_feature in
    select key, value
    from jsonb_each(v_features)
  loop
    if v_weights ? v_feature.key then
      v_z := v_z +
        (v_weights ->> v_feature.key)::double precision *
        v_feature.value::text::double precision;
    end if;
  end loop;

  v_probability := case
    when v_z >= 0 then 1.0 / (1.0 + exp(-v_z))
    else exp(v_z) / (1.0 + exp(v_z))
  end;

  return jsonb_build_object(
    'probability', v_probability,
    'features', v_features
  );
end;
$$;

create or replace function public.match_score_config()
returns jsonb
language sql
immutable
parallel safe
set search_path = public, extensions
as $$
  select jsonb_build_object(
    'muText', to_jsonb(array_fill(0.0::real, array[512])),
    'muImage', to_jsonb(array_fill(0.0::real, array[512])),
    'weights', jsonb_build_object('bias', 0.0, 'cosCentered', 1.0),
    'threshold', 0.5
  )
$$;

create or replace function refresh_item_matches(p_type text, p_item_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions
as $$
declare
  v_threshold real;
  v_embedding extensions.vector(512);
  v_config jsonb;
begin
  select cosine_threshold into v_threshold
  from matching_settings
  where singleton = true;

  if v_threshold is null then
    raise exception 'Matching threshold is not configured';
  end if;

  v_config := jsonb_set(
    public.match_score_config(),
    '{threshold}',
    to_jsonb(v_threshold),
    true
  );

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

  with candidate_scores as (
    select
      le.lost_id,
      fe.found_id,
      (public."scorePair"(
        le.text_embedding,
        fe.image_embedding,
        v_config
      ) ->> 'probability')::real as probability
    from lost_embeddings le
    join lost_items li on li.id = le.lost_id and li.status = 'open'
    join found_embeddings fe on fe.image_embedding is not null
    join found_items fi on fi.id = fe.found_id and fi.status = 'open'
    where p_type = 'found' or le.lost_id = p_item_id
  )
  insert into score_comparison (lost_id, found_id, score)
  select lost_id, found_id, probability
  from candidate_scores
  where probability > (v_config ->> 'threshold')::real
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
