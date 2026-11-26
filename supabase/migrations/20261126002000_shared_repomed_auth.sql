-- Quiz Arena now shares the signed-in RepoMed account; no anonymous player identity.
alter table public.arena_players add column if not exists email text;
drop function if exists public.arena_register_player(text);

create or replace function public.arena_register_player() returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare n text; email_address text; claims jsonb:=auth.jwt(); begin
 if auth.uid() is null then raise exception 'Sign in is required'; end if;
 if coalesce((claims->>'is_anonymous')::boolean,false) then raise exception 'Sign in with your RepoMed account to play'; end if;
 email_address:=lower(btrim(claims->>'email'));
 if email_address is null or email_address='' then raise exception 'A verified account email is required'; end if;
 n:=left(btrim(coalesce(nullif(claims->'user_metadata'->>'full_name',''),nullif(claims->'user_metadata'->>'name',''),split_part(email_address,'@',1))),20);
 if char_length(n)<2 then n:='Student'; end if;
 perform pg_advisory_xact_lock(hashtextextended(lower(n),0));
 if exists(select 1 from public.arena_players where lower(display_name)=lower(n) and id<>auth.uid()) then n:=left(n,14)||' #'||upper(substr(auth.uid()::text,1,4)); end if;
 insert into public.arena_players(id,display_name,email) values(auth.uid(),n,email_address)
 on conflict(id) do update set display_name=excluded.display_name,email=excluded.email,updated_at=now();
 return jsonb_build_object('id',auth.uid(),'display_name',n,'email',email_address);
end $$;
revoke execute on function public.arena_register_player() from anon;
grant execute on function public.arena_register_player() to authenticated;
