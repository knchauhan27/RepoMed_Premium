-- Capture Quiz Arena functions that were created or edited directly in
-- production (SQL editor) so the repository matches the live database.
-- Definitions and grants were exported from production with
-- pg_get_functiondef on 2026-12-12; this migration was marked as applied
-- there, and is only needed to rebuild the database from the repo.
--
--   arena_server_now  - server clock used by Quiz Arena timing
--   arena_game_clock  - per-question countdown polled by quiz-arena/app.js
--   arena_join_room   - live version has a clearer duplicate-name message

begin;

CREATE OR REPLACE FUNCTION public.arena_server_now()
 RETURNS timestamp with time zone
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select clock_timestamp();
$function$;

grant execute on function public.arena_server_now() to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.arena_game_clock(p_room_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  g public.arena_games%rowtype;
  gq public.arena_game_questions%rowtype;
  now_at timestamptz:=clock_timestamp();
  deadline_at timestamptz;
  waiting boolean;
begin
  if not exists (
    select 1 from public.arena_room_participants
    where room_id=p_room_id and player_id=auth.uid()
  ) then raise exception 'You are not a participant'; end if;

  select * into g from public.arena_games where room_id=p_room_id;
  if not found then raise exception 'Game not started'; end if;
  if g.status='completed' then
    return jsonb_build_object('status','completed','phase',g.phase,'question_order',g.current_question_index,'seconds_remaining',0);
  end if;

  select * into gq from public.arena_game_questions
  where game_id=g.id and question_order=g.current_question_index;
  if not found then raise exception 'Game clock is unavailable'; end if;

  waiting:=now_at<gq.question_started_at;
  deadline_at:=case
    when waiting then gq.question_started_at
    when g.phase='answer' then gq.question_ends_at
    else gq.review_ends_at
  end;

  return jsonb_build_object(
    'status',g.status,
    'phase',g.phase,
    'question_order',g.current_question_index,
    'is_waiting_to_start',waiting,
    'seconds_remaining',greatest(0,ceil(extract(epoch from (deadline_at-now_at))))::int
  );
end;
$function$;

revoke all on function public.arena_game_clock(uuid) from public;
grant execute on function public.arena_game_clock(uuid) to authenticated, service_role;

CREATE OR REPLACE FUNCTION public.arena_join_room(p_room_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r arena_rooms%rowtype; uid uuid:=auth.uid(); player_name text; begin
 if uid is null or not exists(select 1 from arena_players where id=uid) then raise exception 'Register your display name first'; end if;
 select * into r from arena_rooms where room_code=upper(btrim(p_room_code)) for update;
 if not found then raise exception 'Room not found'; end if;
 if r.status<>'waiting' then
   if exists(select 1 from arena_room_participants where room_id=r.id and player_id=uid) then return jsonb_build_object('room_id',r.id,'room_code',r.room_code,'resumed',true); end if;
   raise exception 'This room has already started or closed';
 end if;
 if r.expires_at<now() then raise exception 'Room expired'; end if;
 select display_name into player_name from arena_players where id=uid;
 if exists(select 1 from arena_room_participants rp join arena_players p on p.id=rp.player_id where rp.room_id=r.id and lower(p.display_name)=lower(player_name) and rp.player_id<>uid) then raise exception 'A player with that name is already in this room. Change your display name and retry.'; end if;
 if not exists(select 1 from arena_room_participants where room_id=r.id and player_id=uid) and (select count(*) from arena_room_participants where room_id=r.id)>=r.max_players then raise exception 'This room is full'; end if;
 insert into arena_room_participants(room_id,player_id) values(r.id,uid) on conflict(room_id,player_id) do update set last_seen_at=now();
 return jsonb_build_object('room_id',r.id,'room_code',r.room_code);
end $function$;

grant execute on function public.arena_join_room(text) to anon, authenticated, service_role;

commit;
