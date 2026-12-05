-- 운영자 기록 삭제 + 순위표에서 비행기 칸 빼기 (2026-12-05 사용자 요청)
-- 순위표 각 줄에 기록 id(run_id)를 돌려줘서 운영자가 그 기록을 지울 수 있게 함 (삭제 권한은 RLS "운영자만 삭제")
-- 비행기 디자인은 순위표에 안 보여 주므로 plane_model/plane_color는 반환에서 뺌 (runs 칸 자체는 그대로 둠)
-- 적용: SQL Editor에 이 파일 전체를 붙여 넣고 Run (한 번만)
drop function if exists public.leaderboard(text, text, integer);
create function public.leaderboard(p_route text, p_program text, p_limit integer default 50)
returns table (
  rank bigint, run_id uuid, nickname text, time_ms integer, quiz_correct integer, quiz_total integer,
  program text, verse_set text, created_at timestamptz, is_me boolean
)
language sql stable security definer set search_path = '' as $$
  with best as (
    select distinct on (r.user_id) r.*
    from public.runs r
    join public.profiles p on p.id = r.user_id
    where r.route = p_route and r.program = p_program and not p.is_guest
    order by r.user_id, r.time_ms, r.created_at
  ), ranked as (
    select rank() over (order by b.time_ms, b.created_at) as rank, b.id as run_id, p.nickname, b.time_ms, b.quiz_correct, b.quiz_total,
           b.program, b.verse_set, b.created_at, b.user_id = auth.uid() as is_me
    from best b join public.profiles p on p.id = b.user_id
  )
  select * from ranked where rank <= p_limit or is_me order by rank;
$$;
grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;
