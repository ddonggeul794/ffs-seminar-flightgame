-- 회차 제목 (2026-12-05 사용자 요청): "# 밀크1화_천국에 가는지 확인해보세요"처럼 회차마다 제목
-- 같은 회차의 구절은 모두 같은 제목을 가짐 (관리 화면이 회차 단위로 한꺼번에 바꿈). 없으면 null
-- 적용: SQL Editor에 이 파일 전체를 붙여 넣고 Run (한 번만)
alter table public.verses add column if not exists set_title text;
alter table public.verses drop constraint if exists verses_set_title_len;
alter table public.verses add constraint verses_set_title_len check (set_title is null or char_length(set_title) <= 60);
