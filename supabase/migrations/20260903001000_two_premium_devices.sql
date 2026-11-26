begin;

-- Replace the original one-device partial unique index with a lookup index.
drop index if exists public.devices_one_active_per_user_idx;
create index if not exists devices_active_user_idx
  on public.devices (user_id) where revoked_at is null;

-- The advisory lock serialises a user's first two device registrations, so
-- concurrent logins cannot both slip past the two-device limit.
create or replace function public.bind_premium_device(
  p_user_id uuid,
  p_token_hash text,
  p_label text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_device public.devices%rowtype;
  v_active_count integer;
begin
  if p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid device token';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into v_device
  from public.devices
  where user_id = p_user_id and token_hash = p_token_hash and revoked_at is null;

  if found then
    update public.devices set last_seen_at = now() where id = v_device.id;
    return jsonb_build_object('allowed', true, 'created', false);
  end if;

  select count(*) into v_active_count
  from public.devices
  where user_id = p_user_id and revoked_at is null;

  if v_active_count >= 2 then
    return jsonb_build_object('allowed', false, 'reason', 'device_limit_reached');
  end if;

  insert into public.devices (user_id, token_hash, label)
  values (p_user_id, p_token_hash, nullif(left(p_label, 80), ''));

  return jsonb_build_object('allowed', true, 'created', true);
end;
$$;

revoke all on function public.bind_premium_device(uuid, text, text) from public, anon, authenticated;
grant execute on function public.bind_premium_device(uuid, text, text) to service_role;

commit;
