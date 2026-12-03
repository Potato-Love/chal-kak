-- Bind each new publication approval to the exact Storage object version checked by the server.
alter table capture_private.reference_publications
  add column approved_storage_version text,
  add column withdrawal_generation bigint not null default 0,
  add column deletion_pending boolean not null default false,
  add constraint reference_deletion_is_private check (not deletion_pending or published_at is null);

create or replace view capture_private.current_public_references as
select p.id, a.label, p.publication_revision, a.bucket_id, a.object_name, a.storage_object_id
from capture_private.reference_publications p
join capture_private.image_assets a on a.id = p.asset_id
join storage.objects o on o.id = a.storage_object_id
  and o.owner_id = a.owner_id::text and o.bucket_id = a.bucket_id and o.name = a.object_name
where p.published_at is not null
  and (p.approved_storage_version is null or p.approved_storage_version = o.version::text)
  and o.metadata ->> 'mimetype' = 'image/jpeg'
  and case when o.metadata ->> 'size' ~ '^[0-9]{1,8}$'
    then (o.metadata ->> 'size')::integer between 1 and
      case a.bucket_id when 'capture-photos' then 10485760 else 3145728 end
    else false
  end;

create table capture_private.saved_reference_relations (
  user_id uuid not null references auth.users(id) on delete cascade,
  reference_key text not null,
  publication_id uuid references capture_private.reference_publications(id) on delete cascade,
  publication_revision uuid,
  owned_object_id uuid,
  bookmarked_at timestamptz,
  last_used_at timestamptz,
  primary key (user_id, reference_key),
  check (
    (publication_id is null and publication_revision is null and owned_object_id is null and reference_key like 'builtin:%') or
    (publication_id is not null and publication_revision is not null and owned_object_id is null and reference_key = 'public:' || publication_id::text) or
    (publication_id is null and publication_revision is null and owned_object_id is not null and reference_key = 'own:' || owned_object_id::text)
  ),
  check (bookmarked_at is not null or last_used_at is not null)
);
create index saved_reference_relations_publication_idx
  on capture_private.saved_reference_relations (publication_id) where publication_id is not null;
alter table capture_private.saved_reference_relations enable row level security;
revoke all on table capture_private.saved_reference_relations from public, anon, authenticated, service_role;

create function capture_private.builtin_reference_label(p_key text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_key
    when 'builtin:pose-practice' then '전신 연습 사진'
    when 'builtin:pose-practice-02' then '전신 연습 사진 2'
    when 'builtin:pose-practice-03' then '전신 연습 사진 3'
    when 'builtin:pose-practice-04' then '전신 연습 사진 4'
  end
$$;

create function public.get_reference_withdrawal_generation(p_owner uuid, p_object_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select p.withdrawal_generation from capture_private.reference_publications p
    join capture_private.image_assets a on a.id = p.asset_id
    where a.owner_id = p_owner and a.storage_object_id = p_object_id
  ), 0)
$$;

create function public.publish_validated_reference(
  p_owner uuid, p_bucket text, p_name text, p_object_id uuid, p_version text, p_expected_generation bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_asset uuid;
  v_publication uuid;
  v_revision uuid;
  v_label text;
begin
  select case p_bucket when 'capture-photos' then '촬영 사진'
    else coalesce(nullif(left(btrim(o.user_metadata ->> 'label'), 80), ''), '내 레퍼런스')
  end into v_label
  from storage.objects o
  join storage.buckets b on b.id = o.bucket_id and not b.public
  where o.id = p_object_id and o.version::text = p_version and o.owner_id = p_owner::text
    and o.bucket_id = p_bucket and o.name = p_owner::text || '/' || p_name
    and (
      (p_bucket = 'capture-photos' and p_name like 'photo-%')
      or (p_bucket = 'personal-references' and p_name like 'reference-%')
    )
    and p_name ~ '^(photo|reference)-[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
    and o.metadata ->> 'mimetype' = 'image/jpeg'
    and case when o.metadata ->> 'size' ~ '^[0-9]{1,8}$'
      then (o.metadata ->> 'size')::integer between 1 and
        case p_bucket when 'capture-photos' then 10485760 else 3145728 end
      else false
    end
  for update of o;
  if not found then
    raise exception using errcode = 'P0002', message = 'Validated original is unavailable';
  end if;

  insert into capture_private.image_assets (owner_id, storage_object_id, bucket_id, object_name, label)
    values (p_owner, p_object_id, p_bucket, p_owner::text || '/' || p_name, v_label)
    on conflict (storage_object_id) do nothing;
  select a.id into v_asset
    from capture_private.image_assets a
    where a.storage_object_id = p_object_id and a.owner_id = p_owner
      and a.bucket_id = p_bucket and a.object_name = p_owner::text || '/' || p_name;
  if not found then
    raise exception using errcode = 'P0002', message = 'Validated original is unavailable';
  end if;

  if p_expected_generation is distinct from public.get_reference_withdrawal_generation(p_owner, p_object_id) then
    raise exception using errcode = '40001', message = 'Publication was withdrawn during validation';
  end if;
  insert into capture_private.reference_publications as p
    (asset_id, published_at, publication_revision, approved_storage_version)
    values (v_asset, now(), gen_random_uuid(), p_version)
    on conflict (asset_id) do update set
      published_at = case when p.approved_storage_version = excluded.approved_storage_version
        then coalesce(p.published_at, excluded.published_at) else excluded.published_at end,
      publication_revision = case when p.approved_storage_version = excluded.approved_storage_version
        then coalesce(p.publication_revision, excluded.publication_revision) else excluded.publication_revision end,
      approved_storage_version = excluded.approved_storage_version
    where p.withdrawal_generation = p_expected_generation and not p.deletion_pending
    returning p.id, p.publication_revision into v_publication, v_revision;
  if not found then
    raise exception using errcode = '40001', message = 'Publication was withdrawn during validation';
  end if;

  -- Old third-party grants expire. The owner relates directly to their original object.
  delete from capture_private.saved_reference_relations s
    where s.publication_id = v_publication and s.user_id <> p_owner and s.publication_revision <> v_revision;
  return v_publication;
end
$$;

create function public.get_owned_reference_publication(p_bucket text, p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from capture_private.current_public_references r
    where r.bucket_id = p_bucket and r.object_name = auth.uid()::text || '/' || p_name
      and exists (select 1 from capture_private.image_assets a
        where a.storage_object_id = r.storage_object_id and a.owner_id = auth.uid())
  )
$$;

-- Create a private state row even when the member withdraws during their first validation.
-- Lock Storage first so this and the server publish mutation use the same order.
create function capture_private.reserve_withdrawal_row(p_owner uuid, p_bucket text, p_name text, p_object_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_object uuid;
  v_asset uuid;
  v_publication uuid;
  v_label text;
begin
  select o.id, case p_bucket when 'capture-photos' then '촬영 사진'
    else coalesce(nullif(left(btrim(o.user_metadata ->> 'label'), 80), ''), '내 레퍼런스')
  end into v_object, v_label
  from storage.objects o
  where o.owner_id = p_owner::text and o.bucket_id = p_bucket and o.name = p_owner::text || '/' || p_name
    and (p_object_id is null or o.id = p_object_id)
    and (
      (p_bucket = 'capture-photos' and p_name like 'photo-%')
      or (p_bucket = 'personal-references' and p_name like 'reference-%')
    )
    and p_name ~ '^(photo|reference)-[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
  for update;
  if not found then return null; end if;

  insert into capture_private.image_assets (owner_id, storage_object_id, bucket_id, object_name, label)
    values (p_owner, v_object, p_bucket, p_owner::text || '/' || p_name, v_label)
    on conflict (storage_object_id) do nothing;
  select a.id into v_asset from capture_private.image_assets a
  where a.storage_object_id = v_object and a.owner_id = p_owner and a.bucket_id = p_bucket
    and a.object_name = p_owner::text || '/' || p_name;
  if not found then return null; end if;

  insert into capture_private.reference_publications (asset_id)
    values (v_asset) on conflict (asset_id) do nothing;
  select p.id into v_publication from capture_private.reference_publications p where p.asset_id = v_asset for update;
  return v_publication;
end
$$;

create function public.withdraw_owned_reference(p_bucket text, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_publication uuid;
begin
  if v_owner is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;

  perform capture_private.reserve_withdrawal_row(v_owner, p_bucket, p_name, null);
  for v_publication in
    select p.id from capture_private.reference_publications p
    join capture_private.image_assets a on a.id = p.asset_id
    where a.owner_id = v_owner and a.bucket_id = p_bucket and a.object_name = v_owner::text || '/' || p_name
    order by p.id
    for update of p
  loop
    update capture_private.reference_publications p
      set published_at = null, publication_revision = null,
        withdrawal_generation = p.withdrawal_generation + 1
      where p.id = v_publication;
    delete from capture_private.saved_reference_relations s
      where s.publication_id = v_publication and s.user_id <> v_owner;
  end loop;
end
$$;

create function public.prepare_reference_deletion(p_bucket text, p_name text, p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_publication uuid;
begin
  if v_owner is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  if p_object_id is not null then
    v_publication := capture_private.reserve_withdrawal_row(v_owner, p_bucket, p_name, p_object_id);
  end if;
  if v_publication is null then
    raise exception using errcode = 'P0002', message = 'Original is unavailable';
  end if;
  update capture_private.reference_publications p
    set published_at = null, publication_revision = null, deletion_pending = true,
      withdrawal_generation = p.withdrawal_generation + 1
    where p.id = v_publication;
  delete from capture_private.saved_reference_relations s
    where s.publication_id = v_publication and s.user_id <> v_owner;
end
$$;

create function public.reconcile_deleted_reference(p_bucket text, p_name text, p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;
  if p_bucket is null or p_bucket not in ('personal-references', 'capture-photos')
    or p_name is null or p_name like '%/%' or p_object_id is null then
    return;
  end if;
  if exists (select 1 from storage.objects o where o.id = p_object_id) then
    return;
  end if;
  delete from capture_private.image_assets a
    where a.owner_id = v_owner and a.storage_object_id = p_object_id and a.bucket_id = p_bucket
      and a.object_name = v_owner::text || '/' || p_name;
  delete from capture_private.saved_reference_relations s
    where s.user_id = v_owner and s.owned_object_id = p_object_id;
end
$$;

create function capture_private.lock_reference_relation(p_user uuid, p_key text, p_revision uuid)
returns table (key text, publication_id uuid, owned_object_id uuid, revision uuid)
language plpgsql
set search_path = ''
as $$
begin
  if p_user is null then
    raise exception using errcode = '42501', message = 'Authentication required';
  end if;

  key := p_key;
  revision := p_revision;
  if p_revision is not null and p_key ~ '^public:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select p.id into publication_id from capture_private.reference_publications p
    where p.id = substring(p_key from 8)::uuid and p.publication_revision = p_revision
    for update;
    if not found or not exists (
      select 1 from capture_private.current_public_references r
      where r.id = publication_id and r.publication_revision = p_revision
    ) then
      raise exception using errcode = 'P0002', message = 'Reference is unavailable';
    end if;

    select a.storage_object_id into owned_object_id
    from capture_private.reference_publications p
    join capture_private.image_assets a on a.id = p.asset_id
    where p.id = publication_id and a.owner_id = p_user;
    if found then
      key := 'own:' || owned_object_id::text;
      publication_id := null;
      revision := null;
    end if;
  elsif p_revision is null and p_key ~ '^own:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    select o.id into owned_object_id from storage.objects o
    where o.id = substring(p_key from 5)::uuid and o.owner_id = p_user::text
      and o.bucket_id in ('capture-photos', 'personal-references') and storage.foldername(o.name) = array[p_user::text]
    for update;
    if not found then raise exception using errcode = 'P0002', message = 'Reference is unavailable'; end if;
  elsif p_revision is not null or capture_private.builtin_reference_label(p_key) is null then
    raise exception using errcode = 'P0002', message = 'Reference is unavailable';
  end if;

  -- A public alias owned by this member and their direct source share one lock and row.
  perform pg_advisory_xact_lock(hashtextextended(p_user::text || ':' || key, 0));
  return next;
end
$$;

create function public.set_reference_bookmark(p_key text, p_revision uuid, p_saved boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_target record;
begin
  select * into v_target from capture_private.lock_reference_relation(v_user, p_key, p_revision);
  if p_saved then
    insert into capture_private.saved_reference_relations as s
      (user_id, reference_key, publication_id, publication_revision, owned_object_id, bookmarked_at)
      values (v_user, v_target.key, v_target.publication_id, v_target.revision, v_target.owned_object_id, now())
      on conflict (user_id, reference_key) do update set
        publication_revision = excluded.publication_revision,
        bookmarked_at = coalesce(s.bookmarked_at, excluded.bookmarked_at);
  elsif p_saved = false then
    delete from capture_private.saved_reference_relations s
      where s.user_id = v_user and s.reference_key = v_target.key and s.last_used_at is null;
    update capture_private.saved_reference_relations s set bookmarked_at = null
      where s.user_id = v_user and s.reference_key = v_target.key and s.last_used_at is not null;
  end if;
end
$$;

create function public.record_reference_usage(p_key text, p_revision uuid, p_used_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_target record;
begin
  select * into v_target from capture_private.lock_reference_relation(v_user, p_key, p_revision);
  if p_used_at is null or not isfinite(p_used_at) then
    raise exception using errcode = '22023', message = 'Invalid usage time';
  end if;
  insert into capture_private.saved_reference_relations as s
    (user_id, reference_key, publication_id, publication_revision, owned_object_id, last_used_at)
    values (v_user, v_target.key, v_target.publication_id, v_target.revision, v_target.owned_object_id, least(p_used_at, now()))
    on conflict (user_id, reference_key) do update set
      publication_revision = excluded.publication_revision,
      last_used_at = greatest(s.last_used_at, excluded.last_used_at);
end
$$;

create function public.list_saved_reference_relations()
returns table (
  key text, revision uuid, label text, bookmarked_at timestamptz, last_used_at timestamptz,
  source_bucket text, object_name text, alias_key text, alias_revision uuid
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.reference_key, s.publication_revision,
    coalesce(r.label, case o.bucket_id
      when 'capture-photos' then '촬영 사진'
      when 'personal-references' then coalesce(nullif(left(btrim(o.user_metadata ->> 'label'), 80), ''), '내 레퍼런스')
    end, capture_private.builtin_reference_label(s.reference_key)),
    s.bookmarked_at, s.last_used_at, o.bucket_id, storage.filename(o.name),
    'public:' || alias.id::text, alias.publication_revision
  from capture_private.saved_reference_relations s
  left join capture_private.current_public_references r
    on r.id = s.publication_id and r.publication_revision = s.publication_revision
  left join storage.objects o on o.id = s.owned_object_id and o.owner_id = s.user_id::text
    and o.bucket_id in ('capture-photos', 'personal-references') and storage.foldername(o.name) = array[s.user_id::text]
  left join capture_private.current_public_references alias on alias.storage_object_id = o.id
  where s.user_id = auth.uid() and (s.publication_id is null or r.id is not null)
    and (s.owned_object_id is null or o.id is not null)
  order by greatest(s.bookmarked_at, s.last_used_at) desc, s.reference_key
$$;

revoke all on function capture_private.builtin_reference_label(text),
  capture_private.lock_reference_relation(uuid, text, uuid),
  capture_private.reserve_withdrawal_row(uuid, text, text, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.publish_validated_reference(uuid, text, text, uuid, text, bigint),
  public.get_reference_withdrawal_generation(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.publish_validated_reference(uuid, text, text, uuid, text, bigint),
  public.get_reference_withdrawal_generation(uuid, uuid) to service_role;

revoke all on function public.get_owned_reference_publication(text, text),
  public.withdraw_owned_reference(text, text), public.set_reference_bookmark(text, uuid, boolean),
  public.record_reference_usage(text, uuid, timestamptz), public.list_saved_reference_relations(),
  public.reconcile_deleted_reference(text, text, uuid), public.prepare_reference_deletion(text, text, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.get_owned_reference_publication(text, text),
  public.withdraw_owned_reference(text, text), public.set_reference_bookmark(text, uuid, boolean),
  public.record_reference_usage(text, uuid, timestamptz), public.list_saved_reference_relations(),
  public.reconcile_deleted_reference(text, text, uuid), public.prepare_reference_deletion(text, text, uuid)
  to authenticated;
