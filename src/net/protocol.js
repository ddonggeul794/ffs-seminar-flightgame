// 폰↔PC 통신 공통 정의 (명세 6장)
// 명세 6장 메시지 외에 추가로 쓰는 것:
//   폰 → PC  { t: 'restart' }                 같은 코스 다시 시작
//            input 메시지의 rid                마지막으로 받은 throttleReset 번호
//   PC → 폰  { t: 'throttleReset', id }       새 판 시작: 폰 슬라이더를 0으로. PC는 rid === id인 입력이 올 때까지 스로틀을 0으로 봄
//            { t: 'quiz', quizId, type, title, prompt, choices }   명세의 quiz에 title(질문 한 줄) 추가. 답은 안 보냄
//            { t: 'quizResult', quizId, correct, effect, answer }  answer = 정답 번호 (답을 고른 뒤에만 보냄, 화면 표시용)
//            { t: 'quizNext', quizId, type, title, prompt, choices }  다음 고리에서 나올 문제를 미리 보내 둠 (1초마다 다시)
//            { t: 'state', phase: 'quiz', quizId }  퀴즈 시작. 폰은 미리 받은 quizNext면 바로 띄움
//            quizResult에 stacks(부스터 단계)·mul(최고 속도 배율) 추가
//   폰 → PC  restart는 폰에서 확인 창으로 한 번 더 눌렀을 때만 보냄
// 같이 하기 (멀티 명세 11장, MultiRoom.js / controller/lobby.js). 방 QR = controller.html?room=코드&multi=1
//   폰 → PC  { t: 'join', v, userId, nickname, plane: { model, color }, ready }   명세의 join에 plane·ready 추가 (재접속 때 한 번에 복구)
//            { t: 'plane', model, color } / { t: 'ready', ready } / { t: 'leave' }   plane·ready는 1초마다 다시 보냄
//   PC → 폰  { t: 'welcome', slot, color, colorName }  (로비에서 앞사람이 나가 한 칸 당겨질 때도 새 자리로 다시 옴) / { t: 'lobby', players: [{ slot, nickname, ready, online, model, color }], course }
//            { t: 'full', reason: 'full' | 'started' }   started = 레이스 중이라 다음 판에
//            { t: 'hello', v, multi: true }  싱글 화면에서 멀티 방 코드를 쳐서 hello를 보낸 폰 → 멀티 화면으로 다시 열라고
//            { t: 'closed' } PC가 방을 닫음 / { t: 'kicked' } PC가 자리를 비움 / { t: 'replaced' } 같은 사람이 다른 화면으로 들어옴 / { t: 'left' } 나가기 확인
//   폰은 welcome을 받을 때까지 join을 1초마다 다시 보냄. PC는 lobby·state를 1초마다 다시 보냄
// 데이터 채널이 reliable:false라 메시지가 빠질 수 있음 → quiz·quizResult·state는 PC가 주기적으로 다시 보내고,
// 폰은 answer를 quizResult를 받을 때까지 다시 보냄. 같은 quizId는 양쪽 다 한 번만 처리
import gameplay from '../../config/gameplay.json';

export const PROTOCOL_VERSION = 1;

// 헷갈리는 글자(0/O, 1/I/L)는 뺀 방 코드 문자
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeRoomCode(length = gameplay.net.roomCodeLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

// 사용자가 손으로 친 코드도 받아들이도록 대문자 + 허용 문자만 남김
export function normalizeRoomCode(text) {
  return String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// PeerJS 공용 서버의 ID는 전 세계에서 공유되므로 앞에 이 게임 전용 접두사를 붙임
export function roomPeerId(code) {
  return gameplay.net.peerIdPrefix + code;
}

// 데이터 채널 옵션: JSON 직렬화, 순서 보장 안 함(늦게 온 옛 입력이 새 입력을 막지 않게, seq로 걸러냄)
export const CONNECT_OPTIONS = { serialization: 'json', reliable: false };
