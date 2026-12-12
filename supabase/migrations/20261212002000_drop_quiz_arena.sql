-- Remove Quiz Arena completely. The app was deleted from the site and repo;
-- this drops every arena_* function and table (and their data). Nothing
-- outside Quiz Arena depends on these objects (no foreign keys, views,
-- triggers or other functions reference them). Dropping the tables also
-- removes them from the supabase_realtime publication. The pgcrypto
-- extension the arena migration enabled is left in place.

begin;

-- Tables first: their RLS policies call arena_is_member().
drop table if exists
  public.arena_achievements,
  public.arena_answers,
  public.arena_results,
  public.arena_game_questions,
  public.arena_games,
  public.arena_room_participants,
  public.arena_rooms,
  public.arena_questions,
  public.arena_subjects,
  public.arena_admins,
  public.arena_players
  cascade;

drop function if exists public.arena_admin_questions(text, jsonb);
drop function if exists public.arena_advance_if_due(uuid);
drop function if exists public.arena_close_room(uuid);
drop function if exists public.arena_create_room(text, integer, text);
drop function if exists public.arena_game_clock(uuid);
drop function if exists public.arena_game_state(uuid);
drop function if exists public.arena_global_leaderboard(text);
drop function if exists public.arena_is_member(uuid);
drop function if exists public.arena_join_room(text);
drop function if exists public.arena_kick_player(uuid, uuid);
drop function if exists public.arena_leave_room(uuid);
drop function if exists public.arena_presence(uuid);
drop function if exists public.arena_register_player();
drop function if exists public.arena_results(uuid);
drop function if exists public.arena_room_state(uuid);
drop function if exists public.arena_server_now();
drop function if exists public.arena_start_game(uuid);
drop function if exists public.arena_subject_list();
drop function if exists public.arena_submit_answer(uuid, jsonb);

commit;
