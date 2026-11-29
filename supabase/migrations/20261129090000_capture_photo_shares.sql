-- One active link per Storage object. The link remains tied to that object ID after a delete.
create schema if not exists capture_private;
revoke all on schema capture_private from public, anon, authenticated, service_role;

create table capture_private.photo_shares (
  object_id uuid primary key,
  token_hash bytea not null unique,
  expires_at timestamptz not null
);
alter table capture_private.photo_shares enable row level security;
revoke all on table capture_private.photo_shares from public, anon, authenticated, service_role;

-- Storage's RLS deliberately disallows signed URLs. These owner operations have
-- only the permissions they need and check ownership before accessing the link.
create function capture_private.owned_capture_object_id(p_name text)
returns uuid
language sql
stable
set search_path = ''
as $$
  select o.id
  from storage.objects o
  where o.bucket_id = 'capture-photos'
    and o.owner_id = (select auth.uid()::text)
    and o.name = (select auth.uid()::text) || '/' || p_name
    and storage.filename(o.name) = p_name
$$;

create function public.get_capture_photo_share(p_name text)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select s.expires_at
  from capture_private.photo_shares s
  where s.object_id = capture_private.owned_capture_object_id(p_name)
    and s.expires_at > now()
$$;

create function public.create_capture_photo_share(p_name text)
returns table (token text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  photo_id uuid := capture_private.owned_capture_object_id(p_name);
  raw_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  expiry timestamptz := now() + interval '24 hours';
begin
  if photo_id is null then
    raise exception using errcode = '42501', message = 'Capture photo unavailable';
  end if;

  insert into capture_private.photo_shares (object_id, token_hash, expires_at)
  values (photo_id, sha256(convert_to(raw_token, 'UTF8')), expiry)
  on conflict (object_id) do update
    set token_hash = excluded.token_hash, expires_at = excluded.expires_at;

  return query select raw_token, expiry;
end;
$$;

create function public.revoke_capture_photo_share(p_name text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  photo_id uuid := capture_private.owned_capture_object_id(p_name);
begin
  if photo_id is null then
    raise exception using errcode = '42501', message = 'Capture photo unavailable';
  end if;

  delete from capture_private.photo_shares where object_id = photo_id;
end;
$$;

create function public.resolve_capture_photo_share(p_token text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select o.name
  from capture_private.photo_shares s
  join storage.objects o on o.id = s.object_id and o.bucket_id = 'capture-photos'
  where p_token ~ '^[0-9a-f]{64}$'
    and s.token_hash = sha256(convert_to(p_token, 'UTF8'))
    and s.expires_at > now()
$$;

revoke all on function capture_private.owned_capture_object_id(text) from public, anon, authenticated, service_role;
revoke all on function public.get_capture_photo_share(text) from public, anon, authenticated, service_role;
revoke all on function public.create_capture_photo_share(text) from public, anon, authenticated, service_role;
revoke all on function public.revoke_capture_photo_share(text) from public, anon, authenticated, service_role;
revoke all on function public.resolve_capture_photo_share(text) from public, anon, authenticated, service_role;

grant execute on function public.get_capture_photo_share(text) to authenticated;
grant execute on function public.create_capture_photo_share(text) to authenticated;
grant execute on function public.revoke_capture_photo_share(text) to authenticated;
grant execute on function public.resolve_capture_photo_share(text) to service_role;
