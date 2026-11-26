-- Avoid nesting SUM/COUNT inside jsonb_agg in arena_game_state's leaderboard.
-- PostgreSQL rejects nested aggregate calls; aggregate each player's scores first,
-- then build the JSON array from those per-player rows.
create or replace function public.arena_game_state(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  g public.arena_games%rowtype;
  q public.arena_questions%rowtype;
  gq public.arena_game_questions%rowtype;
  outq jsonb;
  mya jsonb;
  board jsonb;
begin
  if not exists (
    select 1 from public.arena_room_participants
    where room_id=p_room_id and player_id=auth.uid()
  ) then
    raise exception 'You are not a participant';
  end if;

  select * into g from public.arena_games where room_id=p_room_id;
  if not found then raise exception 'Game not started'; end if;
  if g.status='completed' then return jsonb_build_object('game',to_jsonb(g)); end if;

  select * into gq from public.arena_game_questions
  where game_id=g.id and question_order=g.current_question_index;
  select * into q from public.arena_questions where id=gq.question_id;

  outq:=jsonb_build_object(
    'question_id',q.id,
    'question_order',gq.question_order,
    'question_started_at',gq.question_started_at,
    'question_ends_at',gq.question_ends_at,
    'review_ends_at',gq.review_ends_at,
    'question_text',q.question_text,
    'question_type',q.question_type,
    'subject_name',(select name from public.arena_subjects where id=q.subject_id),
    'options',q.options
  );

  if g.phase='review' then
    outq:=outq||jsonb_build_object(
      'correct_answer',case
        when q.question_type='mcq' then q.options->>((q.answer_key#>>'{}')::int-1)
        else (select string_agg(v->>'canonical',', ') from jsonb_array_elements(q.answer_key) v)
      end,
      'explanation',q.explanation
    );
  end if;

  select to_jsonb(a)-'player_id'-'game_id'-'question_id' into mya
  from public.arena_answers a
  where a.game_id=g.id and a.question_id=q.id and a.player_id=auth.uid();

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'display_name',scores.display_name,
      'total_score',scores.total_score,
      'correct_count',scores.correct_count
    ) order by scores.total_score desc,scores.correct_count desc
  ),'[]'::jsonb)
  into board
  from (
    select p.id,p.display_name,
      coalesce(sum(a.score),0)::int as total_score,
      count(a.id) filter (where a.is_correct)::int as correct_count
    from public.arena_room_participants rp
    join public.arena_players p on p.id=rp.player_id
    left join public.arena_answers a on a.game_id=g.id and a.player_id=rp.player_id
    where rp.room_id=p_room_id
    group by p.id,p.display_name
  ) scores;

  return jsonb_build_object(
    'game',jsonb_build_object('id',g.id,'status',g.status,'phase',g.phase,'current_question_index',g.current_question_index,'started_at',g.started_at),
    'question',outq,
    'my_answer',mya,
    'leaderboard',board
  );
end;
$$;

grant execute on function public.arena_game_state(uuid) to authenticated;
