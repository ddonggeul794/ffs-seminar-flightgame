// 한 판의 규칙: 타이머, 접지 판정, 활주 정지, 게임 오버, 고리 통과·부스터 (명세 2장, 5.5, 5.6, 5.8, 5.10)
import { stepFlight, placeFlight } from './flight.js';
import { runwayAt, startPose, headingToCompass, angleDiffDeg, airportById } from './world.js';
import { getWorldBuildings } from './city.js';
import { landAt } from './terrain.js';
import { hitBuilding } from './collision.js';
import { ringPassed } from './rings.js';
import gameplay from '../../config/gameplay.json';

const L = gameplay.landing;
const B = gameplay.booster;
const QZ = gameplay.quiz;
const DEG = Math.PI / 180;

// 단계: 'idle'(코스 고르기 전) | 'ready'(활주로 대기, 타이머 전) | 'flying' | 'rollout'(목적지 활주로 위 감속 중)
//       | 'landed'(정지 = 기록 확정) | 'gameover'
export function createRun() {
  return { phase: 'idle', destId: null, program: null, startAt: 0, endAt: 0, reason: '', touchdown: null, ...freshStats() };
}

// 판마다 새로: 통과한 고리, 퀴즈 맞힘/전체, 걸려 있는 부스터들 boosts = [{ remainS }] (하나마다 따로 끝남), 역부스터 slow = { remainS } | null
function freshStats() {
  return { collected: new Set(), quizCorrect: 0, quizTotal: 0, bonusMs: 0, boosts: [], slow: null, lastRing: null, pausedMs: 0, pauseAt: 0 };
}

/** lane: 멀티의 서울 활주로 번호 (싱글 = 1) */
export function startRun(run, flight, destId, program, lane = 1) {
  const p = startPose(lane);
  placeFlight(flight, p.x, p.z, p.heading);
  Object.assign(run, { phase: 'ready', destId, program, startAt: 0, endAt: 0, reason: '', touchdown: null, ...freshStats() });
}

/** 비행 시간 [ms]. 시작 전 0, 끝나면 고정. 퀴즈 답 뒤 재개 대기 시간(pausedMs)은 빼고 셈 */
export function rawElapsedMs(run, now) {
  if (!run.startAt) return 0;
  const t = run.endAt || now;
  return t - run.startAt - run.pausedMs - (run.pauseAt ? t - run.pauseAt : 0);
}

/** 타이머 멈춤/재개 (퀴즈에 답한 순간 ~ 비행 재개). 이미 멈춰 있으면 그대로 */
export function pauseTimer(run, now) { if (run.startAt && !run.pauseAt) run.pauseAt = now; }
export function resumeTimer(run, now) {
  if (!run.pauseAt) return;
  run.pausedMs += now - run.pauseAt;
  run.pauseAt = 0;
}

/** 기록 [ms] = 실제 시간 − 정답 보너스 (정답 1개마다 correctTimeBonusS초). 0 아래로는 안 내려감 */
export function elapsedMs(run, now) {
  return Math.max(0, rawElapsedMs(run, now) - run.bonusMs);
}

/**
 * 한 프레임 진행. now [ms, performance.now]
 * 반환: null | 'start' | 'crash' | 'landed' | 'ring'(고리 통과 — run.lastRing)
 */
export function stepRun(run, flight, input, dt, now) {
  if (!['ready', 'flying', 'rollout'].includes(run.phase)) return null;

  // 부스터/역부스터: 남은 시간은 실제로 비행한 시간만큼 줄어듦 (퀴즈·재개 대기 중엔 그대로)
  // 부스터는 하나마다 +boostBonusPerStack씩 더해짐 (여러 개 = 가중)
  // 멀티(run.manualFx)는 퀴즈 효과·아이템이 달라서 race.js가 speedMul·controlMul을 정해 둠
  if (!run.manualFx) {
    flight.speedMul = run.slow ? B.slowSpeedMul : boostMul(run.boosts.length);
    flight.controlMul = run.slow ? B.slowControlMul : 1;
    for (const b of run.boosts) b.remainS -= dt;
    run.boosts = run.boosts.filter(b => b.remainS > 0);
    if (run.slow && (run.slow.remainS -= dt) <= 0) run.slow = null;
  }

  const prev = { ...flight.pos };
  const ev = stepFlight(flight, input, dt);
  let result = null;

  // 기록 시작: 스로틀을 올려 속도 > 0인 순간 (멀티는 출발 신호 때 race.js가 startAt을 먼저 정해 둠 → 그대로 둠)
  if (run.phase === 'ready' && flight.speed > 0) {
    run.phase = 'flying';
    run.startAt = run.startAt || now;
    result = 'start';
  }

  // 건물·산 충돌: 한 번이면 즉시 게임 오버
  const hit = hitBuilding(flight, getWorldBuildings());
  if (hit) return crash(run, flight, now, hit.type === 'cone' ? '산에 부딪혔어요' : '건물에 부딪혔어요');

  if (ev?.type === 'touchdown') {
    const rw = runwayAt(flight.pos.x, flight.pos.z);
    const fail = rw ? judgeTouchdown(flight, ev, rw)
      : landAt(flight.pos.x, flight.pos.z) ? '활주로 밖 지면에 닿았어요' : '바다에 빠졌어요';
    run.touchdown = { runway: rw?.id ?? null, sinkMps: ev.sinkMps, speedMps: flight.speed };
    if (fail) return crash(run, flight, now, fail);
    // 목적지 활주로만 착륙으로 인정. 다른 활주로는 그냥 굴러가는 것 (다시 이륙 가능)
    if (rw.id === run.destId) run.phase = 'rollout';
  } else if (ev?.type === 'liftoff' && run.phase === 'rollout') {
    run.phase = 'flying';   // 접지 후 다시 떠오름 (복행)
  }

  // 땅 위에서는 항상 활주로 안에 있어야 함
  if (flight.onGround && !runwayAt(flight.pos.x, flight.pos.z)) {
    return crash(run, flight, now, '활주로를 벗어났어요');
  }

  // 목적지 활주로 위에서 완전히 멈춘 순간 = 기록 종료
  if (run.phase === 'rollout' && flight.speed === 0) {
    run.phase = 'landed';
    run.endAt = now;
    flight.frozen = true;
    return 'landed';
  }

  // 고리 통과 → 퀴즈 (한 번 지난 고리는 이 판에서 사라짐)
  if (!flight.onGround) {
    const ring = ringPassed(prev, flight.pos, run.collected);
    if (ring) {
      run.collected.add(ring.id);
      run.lastRing = ring;
      return 'ring';
    }
  }
  return result;
}

/** 답을 고른 순간: 맞힌 문제 수 / 푼 문제 수 기록 */
export function recordQuizAnswer(run, correct) {
  run.quizTotal++;
  if (correct) { run.quizCorrect++; run.bonusMs += QZ.correctTimeBonusS * 1000; }   // 오답은 더하지 않음
}

/** 부스터 n개일 때 최고 속도 배율 */
export const boostMul = n => 1 + B.boostBonusPerStack * n;

/** 정답을 반영하면 부스터가 몇 개가 되나 */
export const boostCountAfterCorrect = run => Math.min(B.boostMaxStacks, run.boosts.length + 1);

/**
 * 비행 재개 순간: 정답 = 부스터 하나 추가 (각자 boostDurationS초 뒤 끝남 → 앞 부스터가 끝나기 전에 또 맞히면 겹쳐서 더 빨라짐)
 *   이미 최대 개수면 가장 먼저 끝날 부스터를 새것으로 바꿈. 역부스터는 풀림
 * 오답 = 부스터는 모두 사라지고 역부스터
 */
export function startQuizEffect(run, correct) {
  if (correct) {
    run.slow = null;
    if (run.boosts.length >= B.boostMaxStacks) run.boosts.sort((a, b) => a.remainS - b.remainS).shift();
    run.boosts.push({ remainS: B.boostDurationS });
  } else {
    run.boosts = [];
    run.slow = { remainS: B.slowDurationS };
  }
}

// 접지 순간 기준 검사. 통과하면 '', 실패하면 이유
function judgeTouchdown(flight, ev, rw) {
  const pitch = ev.pitch / DEG, bank = Math.abs(ev.bank / DEG);
  let hdg = angleDiffDeg(headingToCompass(flight.heading), rw.runwayHeading);
  if (L.allowBothDirections) hdg = Math.min(hdg, 180 - hdg);   // 활주로 양쪽 끝 어느 방향으로 내려도 됨

  if (ev.sinkMps > L.maxSinkMps)   return `너무 세게 내려앉았어요 (하강 ${ev.sinkMps.toFixed(1)} m/s, 기준 ${L.maxSinkMps})`;
  if (flight.speed > L.maxSpeedMps) return `너무 빨라요 (${kmh(flight.speed)} km/h, 기준 ${kmh(L.maxSpeedMps)})`;
  if (pitch < L.minPitchDeg)        return `기수가 너무 숙여졌어요 (${pitch.toFixed(0)}°)`;
  if (pitch > L.maxPitchDeg)        return `기수가 너무 들렸어요 (${pitch.toFixed(0)}°)`;
  if (bank > L.maxBankDeg)          return `날개가 너무 기울었어요 (${bank.toFixed(0)}°, 기준 ${L.maxBankDeg})`;
  if (hdg > L.maxHeadingDiffDeg)    return `활주로 방향과 너무 어긋났어요 (${hdg.toFixed(0)}°, 기준 ${L.maxHeadingDiffDeg})`;
  return '';
}

function crash(run, flight, now, reason) {
  run.phase = 'gameover';
  run.crashPos = { ...flight.pos };
  run.reason = reason;
  run.endAt = now;
  flight.frozen = true;
  flight.speed = 0;
  return 'crash';
}

const kmh = mps => Math.round(mps * 3.6);

export const destinationOf = run => airportById(run.destId);
