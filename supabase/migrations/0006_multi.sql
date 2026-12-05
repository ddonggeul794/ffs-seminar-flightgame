-- 멀티플레이 기록 저장 (멀티 명세 10장, M4)
-- 적용: Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run (한 번만)
--
-- match_sessions: 방(한 판) 단위 결과. PC가 레이스가 끝나면 자기 익명 세션으로 한 줄 저장
-- runs: 멀티 기록은 mode = 'multi'. 폰이 자기 토큰으로 Edge Function(submit-multi-run)을 불러 저장하고,
--       함수가 match_sessions.results와 맞는지 확인함 (게임 오버·시간 초과는 runs에 안 넣고 results에만 남음)
-- 싱글 순위·내 최고 기록은 싱글 기록만 (멀티는 순위가 아니라 방 단위 게임 기록으로 보여 줌, 2026-12-05 결정)

-- =====================================================================
-- match_sessions
-- =====================================================================
create table public.match_sessions (
  id uuid primary key default gen_random_uuid(),
  host_user_id uuid not null references auth.users on delete cascade,   -- PC의 익명 세션
  route text not null,
  program text not null check (program in ('worship', 'seminar', 'milk')),
  verse_set text,
  player_count smallint not null check (player_count between 2 and 4),
  -- [{ slot, user_id, nickname, outcome('landed'|'crash'|'timeout'|'left'), time_ms, place, quiz_correct, quiz_total }]
  results jsonb not null check (jsonb_typeof(results) = 'array' and jsonb_array_length(results) between 2 and 4),
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
create index match_sessions_host_idx on public.match_sessions (host_user_id, created_at desc);
create index match_sessions_results_idx on public.match_sessions using gin (results jsonb_path_ops);
alter table public.match_sessions enable row level security;

create policy "호스트만 추가" on public.match_sessions for insert with check (auth.uid() = host_user_id);
create policy "호스트·참가자·운영자 읽기" on public.match_sessions for select using (
  auth.uid() = host_user_id
  or results @> jsonb_build_array(jsonb_build_object('user_id', auth.uid()::text))
  or public.is_admin()
);
create policy "운영자만 삭제" on public.match_sessions for delete using (public.is_admin());

grant select, insert, delete on public.match_sessions to authenticated;
grant all on public.match_sessions to service_role;

-- =====================================================================
-- runs: 멀티 열 추가
-- =====================================================================
alter table public.runs add column if not exists mode text not null default 'single' check (mode in ('single', 'multi'));
alter table public.runs add column if not exists session_id uuid references public.match_sessions on delete set null;
alter table public.runs add column if not exists slot smallint check (slot between 1 and 4);
alter table public.runs add column if not exists place smallint check (place between 1 and 4);
-- 한 방에서 한 사람은 한 번만 저장
create unique index if not exists runs_session_user_idx on public.runs (session_id, user_id) where session_id is not null;
create index if not exists runs_mode_board_idx on public.runs (route, program, mode, time_ms);

-- =====================================================================
-- 싱글 순위·내 최고 기록은 싱글 기록만 (0005의 leaderboard에 mode 조건 추가)
-- =====================================================================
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
    where r.route = p_route and r.program = p_program and r.mode = 'single' and not p.is_guest
    order by r.user_id, r.time_ms, r.created_at
  ), ranked as (
    select rank() over (order by b.time_ms, b.created_at) as rank, b.id as run_id, p.nickname, b.time_ms, b.quiz_correct, b.quiz_total,
           b.program, b.verse_set, b.created_at, b.user_id = auth.uid() as is_me
    from best b join public.profiles p on p.id = b.user_id
  )
  select * from ranked where rank <= p_limit or is_me order by rank;
$$;
grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;

create or replace function public.my_bests()
returns table (route text, program text, time_ms integer)
language sql stable security invoker set search_path = '' as $$
  select route, program, min(time_ms) from public.runs where user_id = auth.uid() and mode = 'single' group by route, program;
$$;
grant execute on function public.my_bests() to authenticated;
