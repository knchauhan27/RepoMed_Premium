begin;

-- A browser token identifies a browser profile, not a person. The former
-- global UNIQUE constraint prevented a browser that had ever been used with
-- another RepoMed account from being bound to the authenticated account.
-- Device limits are per premium account, so make uniqueness per user instead.
alter table public.devices
  drop constraint if exists devices_token_hash_key;

create unique index if not exists devices_active_user_token_idx
  on public.devices (user_id, token_hash)
  where revoked_at is null;

commit;
