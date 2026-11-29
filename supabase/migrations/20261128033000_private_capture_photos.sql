-- Captures use an authenticated Storage request and one directory per user.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('capture-photos', 'capture-photos', false, 10485760, array['image/jpeg']);

create policy capture_photos_insert_own
on storage.objects for insert to authenticated
with check (
  bucket_id = 'capture-photos'
  and storage.allow_only_operation('object.upload')
  and storage.foldername(name) = array[(select auth.uid())::text]
  and storage.filename(name) ~ '^photo-[0-9]{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.]jpg$'
);

create policy capture_photos_select_own
on storage.objects for select to authenticated
using (
  bucket_id = 'capture-photos'
  and storage.allow_any_operation(array[
    'object.list', 'object.get_authenticated', 'object.get_authenticated_info',
    'object.upload', 'object.delete', 'object.delete_many'
  ])
  and storage.foldername(name) = array[(select auth.uid())::text]
  and owner_id = (select auth.uid())::text
);

create policy capture_photos_delete_own
on storage.objects for delete to authenticated
using (
  bucket_id = 'capture-photos'
  and storage.allow_any_operation(array['object.delete', 'object.delete_many'])
  and storage.foldername(name) = array[(select auth.uid())::text]
  and owner_id = (select auth.uid())::text
);
