-- 테이블 권한(GRANT)을 직접 부여 (0001 다음에 한 번 실행)
-- 새 Supabase 프로젝트는 새 테이블에 anon/authenticated 권한이 자동으로 붙지 않을 수 있음.
-- 실제로 누가 어떤 줄을 보고 고칠 수 있는지는 0001의 RLS 정책이 정함 (여기는 "테이블에 손댈 수 있나"만)

grant usage on schema public to anon, authenticated, service_role;

-- profiles: 로그인한 사람만 (RLS로 본인 줄만). 수정 가능한 열은 0001에서 지정
grant select on public.profiles to authenticated;
grant update (nickname, plane_model, plane_color) on public.profiles to authenticated;

-- verses: 누구나 읽기 (RLS로 출제 켜진 것만), 쓰기는 로그인한 사람 (RLS로 운영자만)
grant select on public.verses to anon, authenticated;
grant insert, update, delete on public.verses to authenticated;

-- runs: 읽기·삭제만 (RLS로 본인/운영자). insert는 Edge Function(service_role)만
grant select, delete on public.runs to authenticated;

-- Edge Function이 쓰는 service_role은 전부
grant all on public.profiles, public.verses, public.runs to service_role;

-- 함수
grant execute on function public.leaderboard(text, text, integer) to anon, authenticated;
grant execute on function public.my_bests() to authenticated;
grant execute on function public.is_admin() to anon, authenticated;
