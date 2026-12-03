begin;
create extension if not exists pgtap with schema extensions;
set local search_path to public, extensions;
select plan(6);

select hasnt_function('public', 'get_capture_photo_share', array['text']);
select hasnt_function('public', 'create_capture_photo_share', array['text']);
select hasnt_function('public', 'revoke_capture_photo_share', array['text']);
select hasnt_function('public', 'resolve_capture_photo_share', array['text']);
select hasnt_table('capture_private', 'photo_shares', 'all legacy link tokens are removed');
select is((select public from storage.buckets where id = 'capture-photos'),
  false, 'capture photos remain in a private bucket');

select * from finish();
rollback;
