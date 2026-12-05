-- 6단계: 계정·기록·구절 테이블 + RLS (명세 7장, 8장)
-- 적용: Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run (한 번만)

-- =====================================================================
-- profiles: auth.users 한 명당 한 줄. 가입하면 트리거가 자동으로 만듦
-- =====================================================================
create table public.profiles (
  id uuid primary key references auth.users on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  role text not null default 'user' check (role in ('user', 'admin')),   -- 운영자 지정은 대시보드에서 직접
  is_guest boolean not null default false,
  plane_model text,
  plane_color text,
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create policy "본인 프로필 읽기" on public.profiles for select using (auth.uid() = id);
create policy "본인 프로필 수정" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
-- role·is_guest는 본인이 못 바꿈: 수정 가능한 열만 허용
revoke update on public.profiles from anon, authenticated;
grant update (nickname, plane_model, plane_color) on public.profiles to authenticated;

-- 운영자인가 (RLS 안에서 profiles를 다시 읽어도 재귀하지 않게 security definer)
create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

-- 가입 시 프로필 생성. 닉네임: 이메일 가입은 입력한 닉네임, 카카오는 카카오 이름, 게스트는 '게스트-xxxx'
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, nickname, is_guest)
  values (
    new.id,
    left(coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'nickname'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'user_name'), ''),
      '게스트-' || substr(new.id::text, 1, 4)
    ), 20),
    coalesce(new.is_anonymous, false)
  );
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- 게스트가 정식 계정으로 연결되면 게스트 표시를 풂 (기록은 그대로 이어받음)
create function public.handle_user_upgraded() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.is_anonymous and not coalesce(new.is_anonymous, false) then
    update public.profiles set is_guest = false where id = new.id;
  end if;
  return new;
end $$;
create trigger on_auth_user_upgraded after update of is_anonymous on auth.users
  for each row execute function public.handle_user_upgraded();

-- =====================================================================
-- verses: 퀴즈 구절 (7단계에서 운영자 화면으로 관리)
-- =====================================================================
create table public.verses (
  id uuid primary key default gen_random_uuid(),
  program text not null check (program in ('worship', 'seminar', 'milk')),
  reference text not null,
  body text not null,
  blank_word text,
  blank_wrong text[],
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  unique (program, reference)
);
alter table public.verses enable row level security;
create policy "출제 켜진 구절은 누구나 읽기" on public.verses for select using (active or public.is_admin());
create policy "운영자만 추가" on public.verses for insert with check (public.is_admin());
create policy "운영자만 수정" on public.verses for update using (public.is_admin()) with check (public.is_admin());
create policy "운영자만 삭제" on public.verses for delete using (public.is_admin());

-- =====================================================================
-- runs: 착륙 성공 기록. 저장은 Edge Function(submit-run)만 함 (검증 후 service role로 insert)
-- =====================================================================
create table public.runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  route text not null,                                   -- 목적지 id (출발은 항상 서울)
  program text not null check (program in ('worship', 'seminar', 'milk')),
  time_ms integer not null check (time_ms > 0),          -- 기록 = 실제 비행 시간 − 정답 보너스
  raw_time_ms integer,                                   -- 실제 비행 시간 (참고용)
  quiz_correct integer not null default 0,
  quiz_total integer not null default 0,
  input_mode text not null check (input_mode in ('phone', 'keyboard')),
  plane_model text,
  plane_color text,
  created_at timestamptz not null default now(),
  check (quiz_correct between 0 and quiz_total)
);
create index runs_board_idx on public.runs (route, program, time_ms);
create index runs_user_idx on public.runs (user_id, created_at desc);
alter table public.runs enable row level security;
create policy "본인 기록 읽기" on public.runs for select using (auth.uid() = user_id or public.is_admin());
create policy "운영자만 삭제" on public.runs for delete using (public.is_admin());
-- insert 정책 없음 = 클라이언트가 직접 못 넣음

-- =====================================================================
-- 순위: 경로 × 프로그램, 사용자당 최고 기록 1개, 게스트 제외 (명세 8장)
-- 상위 p_limit명 + (순위 밖이어도) 내 줄
-- =====================================================================
create function public.leaderboard(p_route text, p_program text, p_limit integer default 50)
returns table (
  rank bigint, nickname text, time_ms integer, quiz_correct integer, quiz_total integer,
  program text, plane_model text, plane_color text, created_at timestamptz, is_me boolean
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
           b.program, b.plane_model, b.plane_color, b.created_at, b.user_id = auth.uid() as is_me
    from best b join public.profiles p on p.id = b.user_id
  )
  select * from ranked where rank <= p_limit or is_me order by rank;
$$;
grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;

-- 내 최고 기록 (경로 × 프로그램마다 1개). 게스트도 자기 기록은 봄
create function public.my_bests()
returns table (route text, program text, time_ms integer)
language sql stable security invoker set search_path = '' as $$
  select route, program, min(time_ms) from public.runs where user_id = auth.uid() group by route, program;
$$;
grant execute on function public.my_bests() to authenticated;
