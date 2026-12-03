-- Catalog read boundaries. Publication writes are reserved until the approval flow is defined.
create table capture_private.image_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  storage_object_id uuid not null unique,
  bucket_id text not null check (bucket_id in ('capture-photos', 'personal-references')),
  object_name text not null,
  label text not null check (char_length(btrim(label)) between 1 and 80),
  created_at timestamptz not null default now(),
  check (storage.foldername(object_name) = array[owner_id::text]),
  check (storage.filename(object_name) ~ '^[^/]+[.]jpg$')
);

create table capture_private.reference_publications (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null unique references capture_private.image_assets(id) on delete cascade,
  published_at timestamptz,
  publication_revision uuid,
  check ((published_at is null) = (publication_revision is null))
);

alter table capture_private.image_assets enable row level security;
alter table capture_private.reference_publications enable row level security;
revoke all on table capture_private.image_assets, capture_private.reference_publications
  from public, anon, authenticated, service_role;

-- The immutable Storage ID prevents a deleted object from being replaced at the same path.
-- The path is also matched so a moved or renamed object cannot be served under old approval.
create view capture_private.current_public_references as
select p.id, a.label, p.publication_revision, a.bucket_id, a.object_name, a.storage_object_id
from capture_private.reference_publications p
join capture_private.image_assets a on a.id = p.asset_id
join storage.objects o on o.id = a.storage_object_id
  and o.owner_id = a.owner_id::text and o.bucket_id = a.bucket_id and o.name = a.object_name
where p.published_at is not null
  and o.metadata ->> 'mimetype' = 'image/jpeg'
  and case when o.metadata ->> 'size' ~ '^[0-9]{1,8}$'
    then (o.metadata ->> 'size')::integer between 1 and
      case a.bucket_id when 'capture-photos' then 10485760 else 3145728 end
    else false
  end;

revoke all on capture_private.current_public_references from public, anon, authenticated, service_role;

create function public.list_public_references(p_before text default null)
returns table (id uuid, label text, revision uuid, cursor text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.label, r.publication_revision, r.id::text
  from capture_private.current_public_references r
  where p_before is null or r.id < case
    when p_before ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then p_before::uuid
    end
  order by r.id desc
  limit 9
$$;

create function public.resolve_public_reference_image(p_id uuid, p_revision uuid)
returns table (bucket_id text, object_name text, storage_object_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select r.bucket_id, r.object_name, r.storage_object_id
  from capture_private.current_public_references r
  where r.id = p_id and r.publication_revision = p_revision
$$;

revoke all on function public.list_public_references(text) from public, anon, authenticated, service_role;
grant execute on function public.list_public_references(text) to anon, authenticated;

revoke all on function public.resolve_public_reference_image(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.resolve_public_reference_image(uuid, uuid) to service_role;
