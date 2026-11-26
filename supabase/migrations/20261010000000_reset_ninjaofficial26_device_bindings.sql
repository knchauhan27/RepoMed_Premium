begin;

-- The site-origin migration from GitHub Pages to repomed.in gives the same
-- browser a new local-storage device token. Revoke only this account's stale
-- bindings so its current authenticated browser can bind again on next load.
do $$
declare
  v_user_id uuid;
begin
  select id into v_user_id
  from auth.users
  where lower(email) = 'ninjaofficial26@gmail.com';

  if v_user_id is null then
    raise exception 'Target account ninjaofficial26@gmail.com was not found';
  end if;

  update public.devices
  set revoked_at = now()
  where user_id = v_user_id
    and revoked_at is null;
end;
$$;

commit;
