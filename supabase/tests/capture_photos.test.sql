begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(10);

select is((select public from storage.buckets where id = 'capture-photos'), false, 'capture bucket is private');
select is(
  (select allowed_mime_types from storage.buckets where id = 'capture-photos'),
  array['image/jpeg'], 'camera upload accepts only JPEG content types'
);

insert into auth.users (id) values
  ('a1000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000002');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';
set local "storage.operation" = 'storage.object.upload';
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner_id) values
  ('capture-photos', 'a1000000-0000-0000-0000-000000000001/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg', 'a1000000-0000-0000-0000-000000000001')
$$, 'owner can upload a capture');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner_id) values
  ('capture-photos', 'a2000000-0000-0000-0000-000000000002/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg', 'a1000000-0000-0000-0000-000000000001')
$$, '42501', 'new row violates row-level security policy for table "objects"', 'upload into another account folder is rejected');

set local "storage.operation" = 'storage.object.get_authenticated';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 1::bigint, 'owner can read their capture');
set local "storage.operation" = 'storage.object.sign';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 0::bigint, 'owner cannot issue a signed URL from the photo policy');

set local "storage.operation" = 'storage.object.list';
set local "request.jwt.claim.sub" = 'a2000000-0000-0000-0000-000000000002';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 0::bigint, 'another account cannot list the capture');

set local "storage.operation" = 'storage.object.delete_many';
set local "storage.allow_delete_query" = 'true';
with removed as (delete from storage.objects where bucket_id = 'capture-photos' returning id)
select is((select count(*) from removed), 0::bigint, 'another account cannot delete the capture');

set local role anon;
set local "request.jwt.claim.sub" = '';
set local "storage.operation" = 'storage.object.get_authenticated';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 0::bigint, 'a guest cannot read the capture');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';
set local "storage.operation" = 'storage.object.delete_many';
with removed as (delete from storage.objects where bucket_id = 'capture-photos' returning id)
select is((select count(*) from removed), 1::bigint, 'owner can delete their capture');

select * from finish();
rollback;
