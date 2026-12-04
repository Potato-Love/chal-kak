-- Keep the marker through partial failures. Auth deletion removes it via the FK.
create table capture_private.account_deletions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  started_at timestamptz not null default now()
);
alter table capture_private.account_deletions enable row level security;
revoke all on capture_private.account_deletions from public, anon, authenticated, service_role;

create function capture_private.account_access_allowed(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from auth.users u where u.id = p_user)
    and not exists (select 1 from capture_private.account_deletions d where d.user_id = p_user)
$$;

-- Shared locks allow concurrent member writes but prevent them from crossing the
-- start-of-deletion boundary. The access check follows the lock in a fresh snapshot.
create function capture_private.lock_active_account(p_user uuid)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_user is null then return false; end if;
  perform pg_catalog.pg_advisory_xact_lock_shared(pg_catalog.hashtextextended(p_user::text, 46142));
  return capture_private.account_access_allowed(p_user);
end
$$;

create function public.begin_account_deletion(p_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user is null then
    raise exception using errcode = '22023', message = 'Account is required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text, 46142));
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception using errcode = 'P0002', message = 'Account is unavailable';
  end if;

  if exists (select 1 from storage.objects o
    where o.owner_id = p_user::text and o.bucket_id not in ('capture-photos', 'personal-references')) then
    raise exception using errcode = 'P0001', message = 'Storage outside account deletion scope';
  end if;

  insert into capture_private.account_deletions (user_id) values (p_user)
    on conflict (user_id) do nothing;
  if not found then return; end if;

  update capture_private.reference_publications p
    set published_at = null, publication_revision = null, deletion_pending = true,
      withdrawal_generation = p.withdrawal_generation + 1
    from capture_private.image_assets a
    where a.id = p.asset_id and a.owner_id = p_user;
  delete from capture_private.saved_reference_relations s
    using capture_private.reference_publications p, capture_private.image_assets a
    where s.publication_id = p.id and p.asset_id = a.id and a.owner_id = p_user;
end
$$;

-- Inventory is restricted to Chal-Kak buckets and is based on Storage ownership.
create function public.list_account_deletion_objects(p_user uuid)
returns table (bucket_id text, object_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id in ('capture-photos', 'personal-references')
    and (o.owner_id = p_user::text
      or (o.owner_id is null and storage.foldername(o.name) = array[p_user::text]))
    and exists (select 1 from capture_private.account_deletions d where d.user_id = p_user)
  order by o.bucket_id, o.name, o.id
  limit 100
$$;

revoke all on function capture_private.account_access_allowed(uuid),
  capture_private.lock_active_account(uuid), public.begin_account_deletion(uuid),
  public.list_account_deletion_objects(uuid) from public, anon, authenticated, service_role;
grant execute on function capture_private.account_access_allowed(uuid),
  capture_private.lock_active_account(uuid) to authenticated;
grant execute on function public.begin_account_deletion(uuid),
  public.list_account_deletion_objects(uuid) to service_role;

create policy account_access_active
on storage.objects as restrictive for all to authenticated
using (bucket_id not in ('capture-photos', 'personal-references')
  or (select capture_private.account_access_allowed(auth.uid())))
with check (bucket_id not in ('capture-photos', 'personal-references')
  or (select capture_private.lock_active_account(auth.uid())));

-- These SECURITY DEFINER paths bypass the Storage RLS guard.
create or replace function public.list_personal_references(p_before text default null)
returns table (object_id uuid, name text, label text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, storage.filename(o.name),
    coalesce(nullif(left(trim(o.user_metadata ->> 'label'), 80), ''), '내 레퍼런스')
  from storage.objects o
  where o.bucket_id = 'personal-references'
    and storage.foldername(o.name) = array[(select auth.uid())::text]
    and o.owner_id = (select auth.uid())::text
    and (select capture_private.account_access_allowed(auth.uid()))
    and (p_before is null or o.name < (select auth.uid()::text) || '/' || p_before)
  order by o.name desc
  limit 9
$$;

create or replace function public.list_saved_reference_relations()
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
  where s.user_id = auth.uid() and (select capture_private.account_access_allowed(auth.uid()))
    and (s.publication_id is null or r.id is not null)
    and (s.owned_object_id is null or o.id is not null)
  order by greatest(s.bookmarked_at, s.last_used_at) desc, s.reference_key
$$;

create or replace function public.publish_validated_reference(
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
  if not capture_private.lock_active_account(p_owner) then
    raise exception using errcode = '42501', message = 'Account is unavailable';
  end if;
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

create or replace function public.withdraw_owned_reference(p_bucket text, p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_publication uuid;
begin
  if not capture_private.lock_active_account(v_owner) then
    raise exception using errcode = '42501', message = 'Account is unavailable';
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

create or replace function public.prepare_reference_deletion(p_bucket text, p_name text, p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_publication uuid;
begin
  if not capture_private.lock_active_account(v_owner) then
    raise exception using errcode = '42501', message = 'Account is unavailable';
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

create or replace function public.reconcile_deleted_reference(p_bucket text, p_name text, p_object_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if not capture_private.lock_active_account(v_owner) then
    raise exception using errcode = '42501', message = 'Account is unavailable';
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

create or replace function capture_private.lock_reference_relation(p_user uuid, p_key text, p_revision uuid)
returns table (key text, publication_id uuid, owned_object_id uuid, revision uuid)
language plpgsql
set search_path = ''
as $$
begin
  if not capture_private.lock_active_account(p_user) then
    raise exception using errcode = '42501', message = 'Account is unavailable';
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
