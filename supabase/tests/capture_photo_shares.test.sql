begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(16);

create temporary table share_test_tokens (label text primary key, token text, expires_at timestamptz);
grant select, insert on share_test_tokens to authenticated, service_role;

insert into storage.objects (id, bucket_id, name, owner_id) values (
  'b1000000-0000-0000-0000-000000000001', 'capture-photos',
  'a1000000-0000-0000-0000-000000000001/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'a1000000-0000-0000-0000-000000000001'
);

set local role anon;
select throws_ok($$select * from public.create_capture_photo_share('unused')$$,
  '42501', 'permission denied for function create_capture_photo_share', 'guest cannot create a link');
select throws_ok($$select public.resolve_capture_photo_share('unused')$$,
  '42501', 'permission denied for function resolve_capture_photo_share', 'guest cannot resolve directly');

set local role authenticated;
set local "request.jwt.claim.sub" = 'a2000000-0000-0000-0000-000000000002';
select is(public.get_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg'),
  null::timestamptz, 'another account cannot see link status');
select throws_ok($$select * from public.create_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg')$$,
  '42501', 'Capture photo unavailable', 'another account cannot share the photo');
select throws_ok($$select public.revoke_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg')$$,
  '42501', 'Capture photo unavailable', 'another account cannot revoke the link');

set local "request.jwt.claim.sub" = 'a1000000-0000-0000-0000-000000000001';
insert into share_test_tokens
select 'first', token, expires_at from public.create_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg');
select is((select length(token) from share_test_tokens where label = 'first'), 64, 'owner receives a 64 character token');
select is(public.get_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg'),
  now() + interval '24 hours', 'owner can check the 24 hour expiration');
select throws_ok($$select public.resolve_capture_photo_share('unused')$$,
  '42501', 'permission denied for function resolve_capture_photo_share', 'signed-in client cannot resolve directly');

set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'first')),
  'a1000000-0000-0000-0000-000000000001/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'server resolves only the shared photo');
select is(public.resolve_capture_photo_share(repeat('0', 64)), null::text, 'unrecognized token does not resolve');

set local role authenticated;
insert into share_test_tokens
select 'rotated', token, expires_at from public.create_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg');
set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'first')),
  null::text, 'replacing the link invalidates the old token');
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'rotated')),
  'a1000000-0000-0000-0000-000000000001/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'replacement token resolves');

reset role;
update capture_private.photo_shares set expires_at = now() - interval '1 second';
set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'rotated')),
  null::text, 'expired token does not resolve');

set local role authenticated;
insert into share_test_tokens
select 'revoked', token, expires_at from public.create_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg');
do $$ begin
  perform public.revoke_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg');
end $$;

set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'revoked')),
  null::text, 'revoked token does not resolve');

set local role authenticated;
insert into share_test_tokens
select 'deleted', token, expires_at from public.create_capture_photo_share('photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg');

reset role;
set local "storage.allow_delete_query" = 'true';
delete from storage.objects where id = 'b1000000-0000-0000-0000-000000000001';
set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'deleted')),
  null::text, 'a deleted photo cannot resolve');

reset role;
insert into storage.objects (id, bucket_id, name, owner_id) values (
  'b1000000-0000-0000-0000-000000000002', 'capture-photos',
  'a1000000-0000-0000-0000-000000000001/photo-1800000000000-b1000000-0000-0000-0000-000000000001.jpg',
  'a1000000-0000-0000-0000-000000000001'
);
set local role service_role;
select is(public.resolve_capture_photo_share((select token from share_test_tokens where label = 'deleted')),
  null::text, 'a new object at the same path does not revive an old link');

select * from finish();
rollback;
