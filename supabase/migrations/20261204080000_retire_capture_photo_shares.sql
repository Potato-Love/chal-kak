-- Removing the RPCs and token table disables legacy clients and invalidates all links.
drop function public.get_capture_photo_share(text);
drop function public.create_capture_photo_share(text);
drop function public.revoke_capture_photo_share(text);
drop function public.resolve_capture_photo_share(text);
drop function capture_private.owned_capture_object_id(text);
drop table capture_private.photo_shares;
