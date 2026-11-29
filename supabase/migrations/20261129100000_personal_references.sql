-- Each reference is a single immutable JPEG. Its display label lives in Storage metadata.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('personal-references', 'personal-references', false, 3145728, array['image/jpeg']);

create policy personal_references_insert_own
on storage.objects for insert to authenticated
with check (
  bucket_id = 'personal-references'
  and storage.allow_only_operation('object.upload')
  and storage.foldername(name) = array[(select auth.uid())::text]
  and storage.filename(name) ~ '^reference-[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
);

create policy personal_references_select_own
on storage.objects for select to authenticated
using (
  bucket_id = 'personal-references'
  and storage.allow_any_operation(array[
    'object.get_authenticated', 'object.get_authenticated_info',
    'object.upload', 'object.delete', 'object.delete_many'
  ])
  and storage.foldername(name) = array[(select auth.uid())::text]
  and owner_id = (select auth.uid())::text
);

create policy personal_references_delete_own
on storage.objects for delete to authenticated
using (
  bucket_id = 'personal-references'
  and storage.allow_any_operation(array['object.delete', 'object.delete_many'])
  and storage.foldername(name) = array[(select auth.uid())::text]
  and owner_id = (select auth.uid())::text
);

-- Storage's object listing does not include user_metadata. Return only fields needed by Library.
create function public.list_personal_references(p_before text default null)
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
    and (p_before is null or o.name < (select auth.uid()::text) || '/' || p_before)
  order by o.name desc
  limit 9
$$;

revoke all on function public.list_personal_references(text) from public, anon, authenticated, service_role;
grant execute on function public.list_personal_references(text) to authenticated;
