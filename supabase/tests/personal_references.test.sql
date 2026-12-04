begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(10);

select is((select public from storage.buckets where id = 'personal-references'), false, 'reference bucket is private');

insert into auth.users (id) values
  ('a1000000-0000-0000-0000-000000000001'),
  ('a2000000-0000-0000-0000-000000000002');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';
set local "storage.operation" = 'storage.object.upload';
select lives_ok($$
  insert into storage.objects (bucket_id, name, owner_id, user_metadata) values
  ('personal-references', 'a1000000-0000-0000-0000-000000000001/reference-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'a1000000-0000-0000-0000-000000000001', '{"label":"내 사진"}')
$$, 'owner can save a private reference with a label');
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner_id) values
  ('personal-references', 'a2000000-0000-0000-0000-000000000002/reference-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'a1000000-0000-0000-0000-000000000001')
$$, '42501', 'new row violates row-level security policy for table "objects"', 'another account directory cannot be used');

select is((select label from public.list_personal_references()), '내 사진', 'owner listing returns the saved label');
select is((select count(*) from public.list_personal_references('reference-1800000000000-b1000000-0000-0000-0000-000000000001.jpg')),
  0::bigint, 'pagination cursor is exclusive');
set local "storage.operation" = 'storage.object.get_authenticated';
select is((select count(*) from storage.objects where bucket_id = 'personal-references'), 1::bigint, 'owner can read the saved file');

set local "request.jwt.claim.sub" = 'a2000000-0000-0000-0000-000000000002';
select is((select count(*) from public.list_personal_references()), 0::bigint, 'another account cannot list the reference');

set local "storage.operation" = 'storage.object.delete_many';
set local "storage.allow_delete_query" = 'true';
with removed as (delete from storage.objects where bucket_id = 'personal-references' returning id)
select is((select count(*) from removed), 0::bigint, 'another account cannot delete the reference');

set local role anon;
set local "request.jwt.claim.sub" = '';
select throws_ok($$select * from public.list_personal_references()$$,
  '42501', 'permission denied for function list_personal_references', 'guest cannot call the account listing');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';
with removed as (delete from storage.objects where bucket_id = 'personal-references' returning id)
select is((select count(*) from removed), 1::bigint, 'owner can delete the reference');

select * from finish();
rollback;
