begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(20);

insert into auth.users (id) values
  ('ba000000-0000-0000-0000-000000000001'),
  ('ba000000-0000-0000-0000-000000000002');

insert into storage.objects (id, bucket_id, name, owner_id, metadata, version) values
  ('ba000000-0000-0000-0000-000000000003', 'capture-photos',
    'ba000000-0000-0000-0000-000000000001/photo-1700000000000-ba000000-0000-0000-0000-000000000003.jpg',
    'ba000000-0000-0000-0000-000000000001', '{"mimetype":"image/jpeg","size":100}',
    'ba000000-0000-0000-0000-000000000009'),
  ('ba000000-0000-0000-0000-000000000004', 'personal-references',
    'ba000000-0000-0000-0000-000000000001/reference-1700000000000-ba000000-0000-0000-0000-000000000004.jpg',
    null, '{"mimetype":"image/jpeg","size":100}', null),
  ('ba000000-0000-0000-0000-000000000005', 'capture-photos',
    'ba000000-0000-0000-0000-000000000002/photo-1700000000000-ba000000-0000-0000-0000-000000000005.jpg',
    'ba000000-0000-0000-0000-000000000002', '{"mimetype":"image/jpeg","size":100}', null),
  ('ba000000-0000-0000-0000-000000000007', 'personal-references',
    'ba000000-0000-0000-0000-000000000001/reference-1700000000000-ba000000-0000-0000-0000-000000000007.jpg',
    'ba000000-0000-0000-0000-000000000002', '{"mimetype":"image/jpeg","size":100}', null);

set local role authenticated;
select ok(not has_function_privilege('public.begin_account_deletion(uuid)', 'EXECUTE'),
  'members cannot begin deletion directly');
select ok(not has_function_privilege('public.list_account_deletion_objects(uuid)', 'EXECUTE'),
  'members cannot enumerate objects for account deletion');

set local role service_role;
select is((select count(*) from list_account_deletion_objects('ba000000-0000-0000-0000-000000000001')),
  0::bigint, 'deletion list requires an active deletion');
do $$
begin
  perform set_config('test.deletion_publication', publish_validated_reference(
    'ba000000-0000-0000-0000-000000000001', 'capture-photos',
    'photo-1700000000000-ba000000-0000-0000-0000-000000000003.jpg',
    'ba000000-0000-0000-0000-000000000003', 'ba000000-0000-0000-0000-000000000009', 0)::text, true);
end $$;

set local role authenticated;
set local "request.jwt.claim.sub" = 'ba000000-0000-0000-0000-000000000002';
select lives_ok($$select public.set_reference_bookmark('public:' || id::text, revision, true)
  from public.list_public_references() where id = current_setting('test.deletion_publication')::uuid$$,
  'another member can save the public photo before deletion');
select is((select count(*) from list_saved_reference_relations()), 1::bigint, 'public bookmark exists');

set local role service_role;
select lives_ok($$select begin_account_deletion('ba000000-0000-0000-0000-000000000001')$$,
  'service can start account deletion');
select lives_ok($$select begin_account_deletion('ba000000-0000-0000-0000-000000000001')$$,
  'deletion can resume');
select is((select count(*) from list_account_deletion_objects('ba000000-0000-0000-0000-000000000001')),
  2::bigint, 'cleanup includes owned and ownerless legacy originals only');
select throws_ok($$select publish_validated_reference(
  'ba000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-ba000000-0000-0000-0000-000000000003.jpg',
  'ba000000-0000-0000-0000-000000000003', 'ba000000-0000-0000-0000-000000000009', 1)$$,
  '42501', 'Account is unavailable', 'privileged publication cannot bypass deletion state');

set local role authenticated;
select is((select count(*) from list_public_references() where id = current_setting('test.deletion_publication')::uuid),
  0::bigint, 'public photo is withdrawn immediately');
select is((select count(*) from list_saved_reference_relations()), 0::bigint, 'other member loses saved relation');
set local "storage.operation" = 'storage.object.get_authenticated';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 1::bigint,
  'the other member retains access to their own photo');

set local "request.jwt.claim.sub" = 'ba000000-0000-0000-0000-000000000001';
select is((select count(*) from storage.objects where bucket_id = 'capture-photos'), 0::bigint,
  'deleting member cannot read their original');
select throws_ok($$select public.set_reference_bookmark('builtin:pose-practice', null, true)$$,
  '42501', 'Account is unavailable', 'deleting member cannot bookmark');
set local "storage.operation" = 'storage.object.upload';
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner_id) values
    ('capture-photos', 'ba000000-0000-0000-0000-000000000001/photo-1700000000000-ba000000-0000-0000-0000-000000000006.jpg',
    'ba000000-0000-0000-0000-000000000001')$$,
  '42501', 'new row violates row-level security policy "account_access_active" for table "objects"', 'deleting member cannot upload');

reset role;
set local "storage.allow_delete_query" = 'true';
delete from storage.objects o
  using list_account_deletion_objects('ba000000-0000-0000-0000-000000000001') d
  where o.bucket_id = d.bucket_id and o.name = d.object_name;
select is((select count(*) from storage.objects where owner_id = 'ba000000-0000-0000-0000-000000000002'),
  2::bigint, 'cleanup preserves another member''s objects, even at the deleting member''s path');
delete from auth.users where id = 'ba000000-0000-0000-0000-000000000001';
select is((select count(*) from capture_private.account_deletions where user_id = 'ba000000-0000-0000-0000-000000000001'),
  0::bigint, 'Auth deletion removes the marker');

set local role authenticated;
select throws_ok($$
  insert into storage.objects (bucket_id, name, owner_id) values
    ('capture-photos', 'ba000000-0000-0000-0000-000000000001/photo-1700000000000-ba000000-0000-0000-0000-000000000006.jpg',
    'ba000000-0000-0000-0000-000000000001')$$,
  '42501', 'new row violates row-level security policy "account_access_active" for table "objects"', 'deleted user token cannot upload');

reset role;
insert into storage.buckets (id, name, public) values ('account-deletion-other-test', 'account-deletion-other-test', false);
insert into storage.objects (bucket_id, name, owner_id)
values ('account-deletion-other-test', 'unrelated.jpg', 'ba000000-0000-0000-0000-000000000002');
set local role service_role;
select throws_ok($$select begin_account_deletion('ba000000-0000-0000-0000-000000000002')$$,
  'P0001', 'Storage outside account deletion scope', 'deletion stops before touching another app bucket');
reset role;
select is((select count(*) from capture_private.account_deletions), 0::bigint,
  'out-of-scope Storage leaves the account active');

select * from finish();
rollback;
