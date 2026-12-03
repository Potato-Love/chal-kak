begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(23);

insert into auth.users (id) values
  ('a0000000-0000-0000-0000-000000000001'),
  ('a0000000-0000-0000-0000-000000000002');

insert into storage.objects (id, bucket_id, name, owner_id, metadata, version) values (
  'a0000000-0000-0000-0000-000000000003', 'capture-photos',
  'a0000000-0000-0000-0000-000000000001/photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000001', '{"mimetype":"image/jpeg","size":1000}',
  'a0000000-0000-0000-0000-000000000005'
);

set local role authenticated;
select ok(not has_function_privilege('public.publish_validated_reference(uuid,text,text,uuid,text,bigint)', 'EXECUTE'),
  'members cannot call the validated publish mutation');
set local role service_role;
select throws_ok($$select publish_validated_reference(
  'a0000000-0000-0000-0000-000000000002', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000005', 0)$$,
  'P0002', 'Validated original is unavailable', 'a validated write still requires exact owner');

do $$
begin
  perform set_config('test.publication_id', publish_validated_reference(
    'a0000000-0000-0000-0000-000000000001', 'capture-photos',
    'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
    'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000005', 0)::text, true);
end $$;
select is(publish_validated_reference(
  'a0000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000005', 0),
  current_setting('test.publication_id')::uuid, 'repeating an approved publication is idempotent');

set local role anon;
do $$
begin
  perform set_config('test.publication_revision', revision::text, true) from list_public_references()
    where id = current_setting('test.publication_id')::uuid;
end $$;
select ok(current_setting('test.publication_revision') is not null, 'guest sees approved photo');
select throws_ok($$select list_saved_reference_relations()$$, '42501', 'permission denied for function list_saved_reference_relations',
  'guest cannot access account relations');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000002';
do $$
declare
  v_key text := 'public:' || current_setting('test.publication_id');
  v_revision uuid := current_setting('test.publication_revision')::uuid;
begin
  perform set_reference_bookmark(v_key, v_revision, true);
  perform record_reference_usage(v_key, v_revision, '2026-01-02T00:00:00Z');
  perform record_reference_usage(v_key, v_revision, '2026-01-01T00:00:00Z');
  perform set_reference_bookmark(v_key, v_revision, false);
  perform withdraw_owned_reference('capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg');
end $$;
select is((select count(*) from list_saved_reference_relations()), 1::bigint, 'other member cannot withdraw publication');
select is((select bookmarked_at from list_saved_reference_relations()), null::timestamptz, 'bookmark removal is independent');
select is((select last_used_at from list_saved_reference_relations()), '2026-01-02T00:00:00Z'::timestamptz,
  'out-of-order capture does not regress the latest usage time');
select is((select object_name from list_saved_reference_relations()), null::text, 'public relation hides the private path');
select throws_ok($$select record_reference_usage('own:a0000000-0000-0000-0000-000000000003', null, now())$$,
  'P0002', 'Reference is unavailable', 'other member cannot create a private source relation');

set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000001';
do $$
begin
  perform record_reference_usage('own:a0000000-0000-0000-0000-000000000003', null, now());
  perform set_reference_bookmark('public:' || current_setting('test.publication_id'),
    current_setting('test.publication_revision')::uuid, true);
  perform reconcile_deleted_reference('capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
    'a0000000-0000-0000-0000-000000000003');
end $$;
select is((select count(*) from list_saved_reference_relations()), 1::bigint,
  'owner public bookmark and private usage are one relation');
select is((select alias_key from list_saved_reference_relations()),
  'public:' || current_setting('test.publication_id'), 'owner sees current public alias for own bookmark');
select ok((select bookmarked_at from list_saved_reference_relations()) is not null, 'cleanup of a live object changes nothing');
do $$
begin
  perform withdraw_owned_reference('capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg');
end $$;
select is((select object_name from list_saved_reference_relations()),
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg', 'owner keeps access to the private source');
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000002';
select is((select count(*) from list_saved_reference_relations()), 0::bigint, 'withdrawal drops other member relations');
select throws_ok($$select set_reference_bookmark('public:' || current_setting('test.publication_id'),
    current_setting('test.publication_revision')::uuid, true)$$,
  'P0002', 'Reference is unavailable', 'stale public revision cannot recreate a relation');

set local role service_role;
select throws_ok($$select publish_validated_reference(
  'a0000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000005', 0)$$,
  '40001', 'Publication was withdrawn during validation', 'stale server validation cannot reverse a withdrawal');
select is(publish_validated_reference(
  'a0000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000005', 1),
  current_setting('test.publication_id')::uuid, 'fresh validation can republish the same reference ID');
reset role;
set local "storage.allow_delete_query" = 'true';
delete from storage.objects where id = 'a0000000-0000-0000-0000-000000000003';
set local role authenticated;
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000001';
do $$
begin
  perform reconcile_deleted_reference('capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
    'a0000000-0000-0000-0000-000000000003');
end $$;
reset role;
select is((select count(*) from capture_private.image_assets
  where storage_object_id = 'a0000000-0000-0000-0000-000000000003'), 0::bigint, 'confirmed deletion removes the mapped asset');
insert into storage.objects (id, bucket_id, name, owner_id, metadata, version) values (
  'a0000000-0000-0000-0000-000000000006', 'capture-photos',
  'a0000000-0000-0000-0000-000000000001/photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000001', '{"mimetype":"image/jpeg","size":1000}',
  'a0000000-0000-0000-0000-000000000007'
);
set local role service_role;
select is(get_reference_withdrawal_generation(
  'a0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000006'),
  0::bigint, 'an original has no previous withdrawal before a first publication');
set local role authenticated;
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000001';
do $$
begin
  perform withdraw_owned_reference('capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg');
end $$;
set local role service_role;
select throws_ok($$select publish_validated_reference(
  'a0000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000007', 0)$$,
  '40001', 'Publication was withdrawn during validation', 'withdrawal blocks the first in-flight publication');
set local role authenticated;
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000002';
select throws_ok($$select prepare_reference_deletion(
  'capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000006')$$,
  'P0002', 'Original is unavailable', 'other member cannot tombstone the original');
set local "request.jwt.claim.sub" = 'a0000000-0000-0000-0000-000000000001';
do $$
begin
  perform prepare_reference_deletion(
    'capture-photos', 'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
    'a0000000-0000-0000-0000-000000000006');
end $$;
set local role service_role;
select throws_ok($$select publish_validated_reference(
  'a0000000-0000-0000-0000-000000000001', 'capture-photos',
  'photo-1700000000000-a0000000-0000-0000-0000-000000000004.jpg',
  'a0000000-0000-0000-0000-000000000006', 'a0000000-0000-0000-0000-000000000007', 2)$$,
  '40001', 'Publication was withdrawn during validation', 'even fresh validation cannot publish a deletion-pending photo');
select * from finish();
rollback;
