-- Schedule each question after the previous question's answer + review window.
-- Previously all 20 questions had the same timestamps, so question 2 was already
-- expired when question 1 ended and the game skipped straight to answer review.
create or replace function public.arena_start_game(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  r public.arena_rooms%rowtype;
  gid uuid;
  qs uuid[];
  mcq_count int;
  short_count int;
  now_at timestamptz:=clock_timestamp();
  qid uuid;
  ord int:=0;
  start_at timestamptz:=now_at+interval '4 seconds';
  secs int;
begin
  select * into r from public.arena_rooms where id=p_room_id for update;
  if r.host_id<>auth.uid() then raise exception 'Only the host can start this room'; end if;
  if r.status<>'waiting' then raise exception 'Room has already started'; end if;
  if (select count(*) from public.arena_room_participants where room_id=p_room_id)<2 then
    raise exception 'At least two players are required';
  end if;

  if r.subject_id is null then
    select count(*) into mcq_count from public.arena_questions
      where is_active and question_type='mcq' and (r.difficulty='Mixed' or difficulty=r.difficulty);
    select array_agg(id order by random()) into qs from (
      select id from (
        select id,subject_id,row_number() over(partition by subject_id order by random()) as rn
        from public.arena_questions
        where is_active and question_type='mcq' and (r.difficulty='Mixed' or difficulty=r.difficulty)
      ) ranked where rn=1 order by random() limit 15
    ) a;
    if mcq_count<15 then
      select array_agg(id order by random()) into qs from (
        select id from public.arena_questions where is_active and question_type='mcq' order by random() limit 15
      ) a;
    end if;
  else
    select count(*) into mcq_count from public.arena_questions
      where is_active and subject_id=r.subject_id and question_type='mcq'
        and (r.difficulty='Mixed' or difficulty=r.difficulty);
    select array_agg(id order by random()) into qs from (
      select id from public.arena_questions where is_active and subject_id=r.subject_id
        and question_type='mcq' and (r.difficulty='Mixed' or difficulty=r.difficulty)
      order by random() limit 15
    ) a;
    if mcq_count<15 then
      select array_agg(id order by random()) into qs from (
        select id from public.arena_questions where is_active and subject_id=r.subject_id
          and question_type='mcq' order by random() limit 15
      ) a;
    end if;
  end if;
  if coalesce(cardinality(qs),0)<15 then raise exception 'Not enough active MCQs for this selection'; end if;

  if r.subject_id is null then
    select count(*) into short_count from public.arena_questions
      where is_active and question_type='short_answer' and (r.difficulty='Mixed' or difficulty=r.difficulty);
    if short_count<5 then
      qs:=qs||(select array_agg(id order by random()) from (
        select id from public.arena_questions where is_active and question_type='short_answer' order by random() limit 5
      ) b);
    else
      qs:=qs||(select array_agg(id order by random()) from (
        select id from (
          select id,subject_id,row_number() over(partition by subject_id order by random()) as rn
          from public.arena_questions where is_active and question_type='short_answer'
            and (r.difficulty='Mixed' or difficulty=r.difficulty)
        ) ranked where rn=1 order by random() limit 5
      ) b);
    end if;
  else
    select count(*) into short_count from public.arena_questions
      where is_active and subject_id=r.subject_id and question_type='short_answer'
        and (r.difficulty='Mixed' or difficulty=r.difficulty);
    if short_count<5 then
      qs:=qs||(select array_agg(id order by random()) from (
        select id from public.arena_questions where is_active and subject_id=r.subject_id
          and question_type='short_answer' order by random() limit 5
      ) b);
    else
      qs:=qs||(select array_agg(id order by random()) from (
        select id from public.arena_questions where is_active and subject_id=r.subject_id
          and question_type='short_answer' and (r.difficulty='Mixed' or difficulty=r.difficulty)
        order by random() limit 5
      ) b);
    end if;
  end if;
  if coalesce(cardinality(qs),0)<20 then raise exception 'Not enough active short-answer questions for this selection'; end if;

  select array_agg(x order by random()) into qs from unnest(qs) x;
  insert into public.arena_games(room_id) values(p_room_id) returning id into gid;
  foreach qid in array qs loop
    ord:=ord+1;
    select time_limit into secs from public.arena_questions where id=qid;
    insert into public.arena_game_questions(
      game_id,question_id,question_order,question_started_at,question_ends_at,review_ends_at
    ) values(
      gid,qid,ord,start_at,start_at+make_interval(secs=>secs),start_at+make_interval(secs=>secs+10)
    );
    start_at:=start_at+make_interval(secs=>secs+10);
  end loop;
  update public.arena_rooms set status='playing' where id=p_room_id;
  return jsonb_build_object('game_id',gid,'starts_at',now_at+interval '4 seconds');
end;
$$;

-- Keep both result CASE branches as text: MCQ option lookup must use ->>.
create or replace function public.arena_results(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  g public.arena_games%rowtype;
  result jsonb;
  questions jsonb;
begin
  if not exists (
    select 1 from public.arena_room_participants
    where room_id=p_room_id and player_id=auth.uid()
  ) then raise exception 'You are not a participant'; end if;
  select * into g from public.arena_games where room_id=p_room_id and status='completed';
  if not found then raise exception 'Results are not ready'; end if;

  select jsonb_agg(jsonb_build_object(
    'display_name',p.display_name,'total_score',r.total_score,'correct_count',r.correct_count,
    'correct_short_concepts',r.correct_short_concepts,'accuracy',r.accuracy,
    'avg_response_ms',r.avg_response_ms,'final_rank',r.final_rank
  ) order by r.final_rank) into result
  from public.arena_results r join public.arena_players p on p.id=r.player_id
  where r.game_id=g.id;

  select jsonb_agg(jsonb_build_object(
    'question_order',gq.question_order,
    'question_text',q.question_text,
    'question_type',q.question_type,
    'options',q.options,
    'correct_answer',case
      when q.question_type='mcq' then q.options->>((q.answer_key#>>'{}')::int-1)
      else (select string_agg(v->>'canonical',', ') from jsonb_array_elements(q.answer_key) v)
    end,
    'explanation',q.explanation,
    'my_answer',(select case
      when q.question_type='mcq' then q.options->>((a.submitted_answer#>>'{}')::int-1)
      else a.submitted_answer#>>'{}'
    end from public.arena_answers a
      where a.game_id=g.id and a.question_id=q.id and a.player_id=auth.uid())
  ) order by gq.question_order) into questions
  from public.arena_game_questions gq
  join public.arena_questions q on q.id=gq.question_id
  where gq.game_id=g.id;

  return jsonb_build_object(
    'room_code',(select room_code from public.arena_rooms where id=p_room_id),
    'subject_name',(select subject_name from public.arena_rooms where id=p_room_id),
    'participants',result,'questions',questions
  );
end;
$$;

grant execute on function public.arena_start_game(uuid),public.arena_results(uuid) to authenticated;
