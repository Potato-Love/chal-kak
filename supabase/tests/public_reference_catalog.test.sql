begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(12);

insert into auth.users (id) values ('f72632f1-42f4-4dc8-85a8-a636fa6ef4c7');

insert into storage.objects (id, bucket_id, name, owner_id, metadata)
select
  format('f72632f1-42f4-4dc8-85a8-a636fa6ef4%02s', n)::uuid,
  'personal-references',
  'f72632f1-42f4-4dc8-85a8-a636fa6ef4c7/reference-' || n || '.jpg',
  'f72632f1-42f4-4dc8-85a8-a636fa6ef4c7',
  jsonb_build_object('mimetype', 'image/jpeg', 'size', case n when 13 then 4000000 else 1000 end)
from generate_series(11, 13) n;

insert into capture_private.image_assets (id, owner_id, storage_object_id, bucket_id, object_name, label)
select
  id,
  owner_id::uuid,
  id,
  bucket_id,
  name,
  case storage.filename(name) when 'reference-11.jpg' then 'Approved reference' else 'Unavailable reference' end
from storage.objects
where owner_id = 'f72632f1-42f4-4dc8-85a8-a636fa6ef4c7';

insert into capture_private.reference_publications (id, asset_id, published_at, publication_revision) values
  ('79dbdf00-c3a1-4992-81a3-4e7947077a11', 'f72632f1-42f4-4dc8-85a8-a636fa6ef411', now(), '79dbdf00-c3a1-4992-81a3-4e7947077a12'),
  ('79dbdf00-c3a1-4992-81a3-4e7947077a21', 'f72632f1-42f4-4dc8-85a8-a636fa6ef412', null, null),
  ('79dbdf00-c3a1-4992-81a3-4e7947077a31', 'f72632f1-42f4-4dc8-85a8-a636fa6ef413', now(), '79dbdf00-c3a1-4992-81a3-4e7947077a32');

select is(has_table_privilege('service_role', 'capture_private.reference_publications', 'UPDATE'), false,
  'server role cannot publish by updating the table');

set local role anon;
select is((select count(*) from public.list_public_references()), 1::bigint,
  'catalog includes only approved entries with a valid original');
select is((select label from public.list_public_references()), 'Approved reference',
  'catalog exposes the display label');
select is((select count(*) from public.list_public_references('79dbdf00-c3a1-4992-81a3-4e7947077a11')), 0::bigint,
  'catalog cursor is exclusive');
select is((select count(*) from public.list_public_references('invalid-cursor')), 0::bigint,
  'catalog rejects malformed cursors without parsing errors');
select throws_ok($$select * from capture_private.image_assets$$,
  '42501', 'permission denied for schema capture_private', 'guest cannot inspect original asset data');
select throws_ok($$select * from public.resolve_public_reference_image(null, null)$$,
  '42501', 'permission denied for function resolve_public_reference_image', 'guest cannot resolve storage paths');

set local role authenticated;
select throws_ok($$select * from public.resolve_public_reference_image(null, null)$$,
  '42501', 'permission denied for function resolve_public_reference_image', 'member cannot resolve storage paths');

set local role service_role;
select is((select bucket_id from public.resolve_public_reference_image(
  '79dbdf00-c3a1-4992-81a3-4e7947077a11', '79dbdf00-c3a1-4992-81a3-4e7947077a12')),
  'personal-references', 'server can resolve the exact approved revision');
select is((select count(*) from public.resolve_public_reference_image(
  '79dbdf00-c3a1-4992-81a3-4e7947077a11', '79dbdf00-c3a1-4992-81a3-4e7947077a32')),
  0::bigint, 'server rejects stale or mismatched publication revisions');

reset role;
set local "storage.allow_delete_query" = 'true';
delete from storage.objects where id = 'f72632f1-42f4-4dc8-85a8-a636fa6ef411';
set local role anon;
select is((select count(*) from public.list_public_references()), 0::bigint,
  'catalog excludes deleted originals');

reset role;
insert into storage.objects (bucket_id, name, owner_id, metadata) values
  ('personal-references', 'f72632f1-42f4-4dc8-85a8-a636fa6ef4c7/reference-11.jpg',
    'f72632f1-42f4-4dc8-85a8-a636fa6ef4c7', '{"mimetype":"image/jpeg","size":1000}');
set local role service_role;
select is((select count(*) from public.resolve_public_reference_image(
  '79dbdf00-c3a1-4992-81a3-4e7947077a11', '79dbdf00-c3a1-4992-81a3-4e7947077a12')),
  0::bigint, 'same-path replacement cannot revive a previous publication');

select * from finish();
rollback;
