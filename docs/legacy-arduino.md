# 자이로 비행기 게임 프로젝트

아두이노 MPU-6050 자이로센서로 비행기를 조종하는 브라우저 게임. 사용자는 원리를 배우면서 진행하는 것이 목적.

## 하드웨어
- 보드: Arduino Uno, FQBN: `arduino:avr:uno`
- 포트: **COM14** (기본값은 COM12였으나 2026-11-13 `arduino-cli board list`로 확인한 실제 포트는 COM14, "Serial Port (USB)"로 표시됨. 바뀌면 여기 갱신)
- MPU-6050: VCC-5V, GND-GND, SCL-A5, SDA-A4 (I2C 주소 0x68)
- 택트스위치: D2 = **파란 버튼**(영점 재설정 + 게임에서 처음 위치로 복귀), D3 = **빨간 버튼**(게임에서 출발 / 비행 중 부스트), 반대쪽은 GND, `INPUT_PULLUP` 사용 (누르면 LOW)
- 컨트롤러 안에 센서가 반대로 장착되어 있어 좌우(roll)가 반대 → 게임에서 `SENSOR_ROLL_SIGN = -1`로 보정
- 가변저항: 가운데 핀 A0 (스로틀)
- 패시브 부저: D9 (`tone()` 사용)

## 개발 환경 규칙
- Windows PowerShell 환경. 컴파일/업로드는 arduino-cli 사용.
  - 컴파일: `arduino-cli compile --fqbn arduino:avr:uno sketches/<이름>`
  - 업로드: `arduino-cli upload -p COM14 --fqbn arduino:avr:uno sketches/<이름>`
  - 시리얼 몇 초 읽기: .NET `System.IO.Ports.SerialPort`로 열고 `ReadExisting()`을 4초 정도 반복한 뒤 Close
- 시리얼 확인은 115200 baud로 **몇 초만** 읽기. 끝나지 않는 `arduino-cli monitor` 명령 금지.
- 게임(브라우저)이 시리얼 포트를 열고 있으면 업로드 불가 — 업로드 전 브라우저 연결 해제.
- `.bat` 파일에는 한글을 쓰지 않는다 (cmd가 CP949로 읽어 UTF-8 한글이 깨지고 명령까지 망가짐). 게임 실행은 `start-game.bat`.
- 이 PC의 COM3~COM10은 모두 Bluetooth 가상 포트(아두이노 아님).

## 게임 서버 / 폰 컨트롤러
- `server/server.py` (Python + aiohttp, 의존성 `server/requirements.txt`). `start-game.bat`으로 실행.
  - HTTP :8000 = PC 게임(`game/index.html`), HTTPS :8443 = 폰 컨트롤러(`game/phone.html`, `/phone`), WebSocket `/ws?role=phone|display`
  - 자체 서명 인증서는 처음 실행 시 `server/certs/`에 자동 생성. 핫스팟 IP는 `/api/info`가 매번 새로 찾음
- 게임 입력 소스: `inputSources = { keyboard, sensor(아두이노), phone }` — 새 입력은 여기에 추가

## 학습 원칙
- 아두이노 쪽은 MPU6050 라이브러리의 DMP/자동 융합 금지. Wire로 레지스터를 직접 읽어 계산.
- 코드에 한국어 주석, 물리적 의미(단위, 스케일 값 등) 명시.
- 게임 코드에서 조정 가능한 수치(선회 속도, 감도, 고리 크기 등)는 파일 맨 위 상수로 모은다.
- 단계별 진행: 각 단계 후 반드시 멈추고 (1) 한 일 (2) 핵심 코드 동작 원리를 설명한 뒤 사용자가 "다음"이라고 할 때까지 대기.

## 단계
1. `sketches/step1_raw` — 원시값 읽기
2. `sketches/step2_angle` — 각도 계산과 상보 필터
3. `sketches/controller` — 컨트롤러 완성. 50Hz로 `roll,pitch,throttle,cal,boost\n` 전송, PC에서 `B\n` 받으면 효과음
4. `game/index.html` — 키보드 조종 프로토타입 (Three.js CDN, 입력 객체 추상화)
5. Web Serial 연결 (감도, 데드존)
6. 고리 통과 미션 (점수, 타이머, 통과 시 `B\n` 전송)

게임 전체 기획과 앞으로의 개발 방향은 @docs/game-plan.md 를 따른다.
