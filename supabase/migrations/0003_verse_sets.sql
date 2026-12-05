-- 구절 회차 (2026-12-05 사용자 요청): 예배·세미나는 날짜(YYMMDD, 예: 261202), 밀크는 화수(1, 2, ...)
-- 플레이할 때 프로그램 + 회차를 골라 그 회차 구절로만 퀴즈. 순위는 그대로 경로 × 프로그램, 기록에 회차를 남김
-- 적용: SQL Editor에 이 파일 전체를 붙여 넣고 Run (한 번만)

-- 1) 구절에 회차 칸. 이미 올린 예배 구절은 261202 회차로
alter table public.verses add column if not exists set_label text not null default '';
update public.verses set set_label = '261202' where program = 'worship' and set_label = '';
alter table public.verses alter column set_label drop default;

-- 같은 장절이라도 회차가 다르면 따로 저장
alter table public.verses drop constraint if exists verses_program_reference_key;
alter table public.verses add constraint verses_program_set_reference_key unique (program, set_label, reference);

-- 2) 기록에 회차 (참고·표시용)
alter table public.runs add column if not exists verse_set text;

-- 3) 순위표에 회차 칸 추가 (반환 모양이 바뀌어서 지우고 다시 만듦)
drop function if exists public.leaderboard(text, text, integer);
create function public.leaderboard(p_route text, p_program text, p_limit integer default 50)
returns table (
  rank bigint, nickname text, time_ms integer, quiz_correct integer, quiz_total integer,
  program text, verse_set text, plane_model text, plane_color text, created_at timestamptz, is_me boolean
)
language sql stable security definer set search_path = '' as $$
  with best as (
    select distinct on (r.user_id) r.*
    from public.runs r
    join public.profiles p on p.id = r.user_id
    where r.route = p_route and r.program = p_program and not p.is_guest
    order by r.user_id, r.time_ms, r.created_at
  ), ranked as (
    select rank() over (order by b.time_ms, b.created_at) as rank, p.nickname, b.time_ms, b.quiz_correct, b.quiz_total,
           b.program, b.verse_set, b.plane_model, b.plane_color, b.created_at, b.user_id = auth.uid() as is_me
    from best b join public.profiles p on p.id = b.user_id
  )
  select * from ranked where rank <= p_limit or is_me order by rank;
$$;
grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;
