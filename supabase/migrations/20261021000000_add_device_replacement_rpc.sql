begin;

-- Browser storage tokens can legitimately change after a domain move, browser
-- reset, or storage cleanup. Let an authenticated premium user explicitly
-- replace their least-recently-used active token while keeping the maximum of
-- two active tokens per account. The advisory lock makes the replacement
-- atomic with normal device binding.
create or replace function public.replace_oldest_premium_device(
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
  v_existing public.devices%rowtype;
  v_replaced public.devices%rowtype;
  v_active_count integer;
begin
  if p_token_hash !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid device token';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 0));

  select * into v_existing
  from public.devices
  where user_id = p_user_id and token_hash = p_token_hash and revoked_at is null;
  if found then
    update public.devices set last_seen_at = now() where id = v_existing.id;
    return jsonb_build_object('allowed', true, 'created', false, 'replaced', false);
  end if;

  select count(*) into v_active_count
  from public.devices
  where user_id = p_user_id and revoked_at is null;

  if v_active_count >= 2 then
    select * into v_replaced
    from public.devices
    where user_id = p_user_id and revoked_at is null
    order by last_seen_at asc, first_seen_at asc, id asc
    limit 1
    for update;

    update public.devices set revoked_at = now() where id = v_replaced.id;
  end if;

  insert into public.devices (user_id, token_hash, label)
  values (p_user_id, p_token_hash, nullif(left(p_label, 80), ''));

  return jsonb_build_object(
    'allowed', true,
    'created', true,
    'replaced', v_active_count >= 2,
    'replaced_label', case when v_active_count >= 2 then v_replaced.label else null end
  );
end;
$$;

revoke all on function public.replace_oldest_premium_device(uuid, text, text) from public, anon, authenticated;
grant execute on function public.replace_oldest_premium_device(uuid, text, text) to service_role;

commit;
