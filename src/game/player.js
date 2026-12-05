// 플레이어 한 명의 게임 상태 (멀티 명세 M0). 싱글 = 플레이어 1명짜리 배열
//   slot   : 자리 번호 1~4 (싱글 = 1)
//   input  : 조종 입력 (InputSource: roll/pitch/throttle). 비행을 시작할 때 정해짐
//   link   : 퀴즈·상태 메시지를 보낼 폰 연결 (send(msg)). 싱글은 입력 모드와 상관없이 폰
//   flight : 비행 상태 (flight.js) / run : 타이머·고리·부스터·퀴즈 점수 (run.js)
//   quiz   : 이 사람의 문제 뭉치와 진행 중인 퀴즈
//   prevPose, pose : 고정 간격 물리의 직전 단계 자세 / 화면에 그릴 섞인 자세 (loop.js)
import { createFlightState } from './flight.js';
import { createRun } from './run.js';
import { capturePose } from './loop.js';

export function createPlayer({ slot = 1, input = null, link = null } = {}) {
  const flight = createFlightState();
  return {
    slot, input, link, flight,
    run: createRun(),
    // active = null | { id, q, stage: 'question' | 'result' | 'countdown', choice, correct, stacks, until [ms] }
    // upcoming = 다음 고리에서 나올 문제 (폰에 미리 보내 둠). seq = 문제 번호 — 판이 바뀌어도 이어서 셈 (폰이 같은 id를 한 번만 처리하므로)
    quiz: { deck: null, active: null, upcoming: null, seq: 0, lastSend: 0, lastNextSend: 0 },
    lastPhase: null, lastPhaseSent: 0,   // 폰에 마지막으로 보낸 단계
    resultTimer: 0,                      // 충돌 → 게임 오버 화면까지 기다리는 타이머
    prevPose: capturePose(flight),
    pose: capturePose(flight),
  };
}

/** 새 판: 문제 뭉치 교체, 진행 중 퀴즈 비움 (seq는 유지) */
export function resetPlayerQuiz(p, deck) {
  Object.assign(p.quiz, { deck, active: null, upcoming: null, lastSend: 0, lastNextSend: 0 });
}

/** 순간이동(새 판) 뒤: 섞을 자세를 지금 자세로 맞춤 */
export function syncPose(p) {
  capturePose(p.flight, p.prevPose);
  capturePose(p.flight, p.pose);
}
