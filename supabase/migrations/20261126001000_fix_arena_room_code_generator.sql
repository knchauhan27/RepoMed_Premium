-- Correct the room-code generator for Supabase projects where pgcrypto's
-- gen_random_bytes() is not visible on the function search_path.
create or replace function public.arena_create_room(p_subject text,p_max_players int default 10,p_difficulty text default 'Mixed') returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); sid smallint; rid uuid; code text; nm text; begin
 if uid is null or not exists(select 1 from arena_players where id=uid) then raise exception 'Register your display name first'; end if;
 if p_max_players not between 2 and 10 then raise exception 'Room capacity must be 2–10'; end if;
 if p_difficulty not in ('Mixed','Easy','Medium','Hard') then raise exception 'Invalid difficulty'; end if;
 if p_subject<>'All Subjects' then select id into sid from arena_subjects where name=p_subject and is_active; if sid is null then raise exception 'Unknown subject'; end if; end if;
 select display_name into nm from arena_players where id=uid;
 loop code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,6)); exit when not exists(select 1 from arena_rooms where room_code=code); end loop;
 insert into arena_rooms(room_code,host_id,subject_id,subject_name,max_players,difficulty) values(code,uid,sid,p_subject,p_max_players,p_difficulty) returning id into rid;
 insert into arena_room_participants(room_id,player_id,is_host) values(rid,uid,true);
 return jsonb_build_object('room_id',rid,'room_code',code,'host_name',nm);
end $$;
grant execute on function public.arena_create_room(text,int,text) to anon,authenticated;
