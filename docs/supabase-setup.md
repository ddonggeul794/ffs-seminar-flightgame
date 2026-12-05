# Supabase · 카카오 로그인 설정 안내 (6단계)

코드는 준비돼 있고, 아래는 사람이 대시보드에서 한 번 해야 하는 설정이다. 순서대로 하면 된다.

## 1. Supabase 프로젝트 만들기
1. https://supabase.com 가입 → **New project**. 지역은 `Northeast Asia (Seoul)`.
2. 만들어지면 **Project Settings → API**(또는 상단 **Connect**)에서 두 값을 복사:
   - **Project URL** (`https://<ref>.supabase.co`) — `<ref>`가 프로젝트 ref
   - **anon / publishable key** (공개용 키. `service_role`/`secret` 키는 절대 쓰지 말 것)

## 2. 테이블 만들기
**SQL Editor → New query**에 아래 파일을 **순서대로** 하나씩 전체를 붙여 넣고 **Run** (각각 한 번만):
`0001_init.sql` → `0002_grants.sql` → `0003_verse_sets.sql` (모두 `supabase/migrations/` 안)

## 3. 로그인 설정 (Authentication)
- **Sign In / Providers**
  - **Allow anonymous sign-ins** 켜기 (게스트 로그인)
  - **Email**: 켜져 있음. **Confirm email은 반드시 끄기** — 아이디 로그인은 가짜 주소(`아이디@id.ffs-flight.invalid`)를 써서 확인 메일을 받을 수 없음
- **URL Configuration**
  - Site URL: `https://ddonggeul794.github.io/ffs-seminar-flightgame/`
  - Redirect URLs에 추가: `https://ddonggeul794.github.io/ffs-seminar-flightgame/**`, `http://localhost:5173/**`

## 4. 기록 저장 함수 배포 (Edge Function `submit-run`)
PC 터미널에서 (프로젝트 폴더):
```
npx supabase login
npx supabase functions deploy submit-run --use-api --remote=<ref>
```
- `login`은 브라우저가 열려 로그인한다.
- `config/`의 목표 시간·검증 비율을 바꾸면 `npm run sync:functions` 후 다시 배포.

## 5. 게임에 주소·키 넣기
- **배포 사이트**: GitHub 저장소 → Settings → Secrets and variables → Actions → **Variables** 탭 → New repository variable
  - `VITE_SUPABASE_URL` = Project URL
  - `VITE_SUPABASE_ANON_KEY` = anon / publishable key
  - 등록 후 Actions 탭에서 배포를 다시 실행(또는 아무 커밋 push)
- **내 PC에서 개발할 때**: `.env.example`을 `.env.local`로 복사하고 같은 두 값 입력 (`.env.local`은 git에 안 올라감)

## 6. 카카오 로그인
1. https://developers.kakao.com → 로그인 → **내 애플리케이션 → 애플리케이션 추가** (앱 이름 예: 진영님 비행 게임)
2. **앱 키**에서 **REST API 키** 복사 → Supabase의 *Client ID*
3. **제품 설정 → 카카오 로그인**: 활성화 **ON**, **Redirect URI**에 `https://<ref>.supabase.co/auth/v1/callback` 등록
4. **제품 설정 → 카카오 로그인 → 보안**: **Client Secret** 코드 생성, 활성화 상태 **사용함** → Supabase의 *Client Secret*
5. **동의항목**: **닉네임**(profile_nickname)을 필수 동의로. (이메일은 비즈 앱 심사가 필요하므로 받지 않음)
6. **앱 설정 → 플랫폼 → Web**: 사이트 도메인 `https://ddonggeul794.github.io`, `http://localhost:5173`
7. Supabase **Authentication → Sign In / Providers → Kakao**: 켜고 REST API 키 / Client Secret 입력, **Allow users without an email** 켜기 → Save

## 7. 운영자 지정
본인이 한 번 로그인한 뒤 Supabase **Table Editor → profiles**에서 내 줄의 `role`을 `admin`으로 바꾼다. 메인 화면에 "구절 관리" 탭이 보이면 성공.

## 아이디 계정 비밀번호를 잊었을 때
SQL Editor에서 (아이디와 새 비밀번호를 바꿔서):
```sql
update auth.users set encrypted_password = crypt('새비밀번호', gen_salt('bf'))
where email = '아이디@id.ffs-flight.invalid';
```

## 확인할 것 (6단계 완료 기준)
- 이메일·카카오로 로그인한 계정의 착륙 기록이 **기록 순위** 탭의 해당 경로×프로그램에 뜬다
- 게스트 기록은 순위에 안 뜨고 **내 기록 전체**에만 보인다
