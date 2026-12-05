# 진영님! (예배/세미나/밀크) 10분 남았어요!

서울 활주로에서 이륙해 목적지 활주로에 완전히 멈출 때까지의 시간을 겨루는 웹 비행 기록 게임. 화면은 PC, 조종은 핸드폰 기울기(또는 키보드). 고리를 지나면 성경 구절 퀴즈가 나온다.

## 지금 하는 일

- 싱글플레이: `docs/GAME_SPEC.md` 기준으로 **구현 완료**.
- **현재 작업: 멀티플레이.** `docs/MULTIPLAYER_SPEC.md`의 개발 단계를 M0부터 순서대로 진행한다.
- 작업을 시작할 때 관련 명세 파일을 먼저 읽는다. 명세는 필요할 때만 열고, 이 파일에 내용을 옮겨 적지 않는다.

## 작업 방식

1. 개발 단계는 한 번에 하나씩. 각 단계의 "완료 기준"을 만족하면 멈추고, 내가 폰으로 테스트한 뒤 다음 단계로 넘어간다.
2. 단계를 시작할 때 먼저 짧은 계획(바꿀 파일, 새로 만들 파일, 확인 방법)을 말하고 나서 구현한다.
3. 명세와 다르게 가야 할 이유가 생기면 임의로 바꾸지 말고 먼저 묻는다. 명세에 없는 세부사항은 합리적으로 정하고, 정한 내용을 알려준다.
4. 난이도·속도·판정 기준·지속 시간 같은 숫자는 코드에 박지 말고 `config/gameplay.json`에 모은다. 멀티 전용 값은 `multi` 항목에 둔다.
5. API 키·비밀값은 절대 클라이언트 코드에 넣지 않는다.
6. 싱글플레이 동작을 깨지 않는다. 멀티 작업 후에도 싱글이 그대로 동작하는지 확인한다.

## 기술 스택

| 역할 | 도구 |
| --- | --- |
| PC 게임 화면 | JavaScript + Three.js, 빌드 Vite |
| 폰 컨트롤러 | 같은 Vite 프로젝트의 `controller.html` (DeviceOrientation, 스로틀 슬라이더, 퀴즈 화면) |
| 폰↔PC 통신 | PeerJS (WebRTC DataChannel). 조종 입력에 Supabase Realtime을 쓰지 않는다 |
| 로그인 | Supabase Auth (익명, 카카오 OAuth, 이메일) |
| DB | Supabase Postgres + RLS |
| 서버 함수 | Supabase Edge Function (기록 검증 등) |
| 배포 | GitHub Pages + GitHub Actions |

## 폴더 구조

```
index.html          # PC 게임
controller.html     # 폰 컨트롤러
src/game/           # 비행 모델, 월드/청크, 충돌, 착륙 판정, 고리
src/input/          # PhoneInput, KeyboardInput
src/net/            # PeerJS 연결, 메시지 프로토콜
src/quiz/           # 문제 생성, 퀴즈 UI
src/ui/             # 메인 화면, HUD, 레이더
src/admin/          # 구절 관리
src/supabase/       # 클라이언트, 쿼리
config/             # airports.json, gameplay.json
supabase/           # migrations, functions
docs/               # GAME_SPEC.md(싱글), MULTIPLAYER_SPEC.md(멀티)
```

## 주의 사항

- 폰 센서는 HTTPS에서만 동작한다. 로컬 폰 테스트는 Vite HTTPS 옵션 등을 쓴다.
- 테스트 기기: 갤럭시 S25(안드로이드, 크롬), PC는 Windows.
- 성경 본문은 운영자가 입력한 텍스트만 쓴다. 성경 전문 데이터를 앱에 넣지 않는다.
- OpenStreetMap 데이터를 쓰면 출처 표기(ODbL)를 넣는다.
