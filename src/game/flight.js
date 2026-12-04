// 아케이드 비행 모델 (명세 5.3). 기존 시뮬레이션의 물리를 그대로 옮기고 수치는 gameplay.json으로 뺌
// 좌표: 앞 = -Z, 위 = +Y, 오른쪽 = +X. 길이 [m], 속도 [m/s], 각도 [rad]
import gameplay from '../../config/gameplay.json';

const F = gameplay.flight;
const DEG = Math.PI / 180;

export function createFlightState() {
  const s = {
    phase: 'ready',   // 'ready'(활주로 대기) | 'flying'(움직이는 중) | 'crashed'
    pos: { x: 0, y: 0, z: 0 },
    heading: 0,       // 진행 방향(요) [rad]. 0 = -Z
    bank: 0,          // 기울기(롤) [rad]. + = 오른쪽
    pitch: 0,         // 기수 각도 [rad]. + = 위
    speed: 0,         // [m/s]
    onGround: true,
  };
  resetFlight(s);
  return s;
}

export function resetFlight(s) {
  s.phase = 'ready';
  s.pos.x = 0; s.pos.y = F.planeGroundYM; s.pos.z = 0;
  s.heading = 0; s.bank = 0; s.pitch = 0; s.speed = 0;
  s.onGround = true;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// 목표값을 일정 빠르기 rate [1/s]로 따라감
const approach = (cur, target, rate, dt) => cur + (target - cur) * Math.min(1, rate * dt);

/**
 * 한 프레임 진행. input: { roll, pitch, throttle }, dt [s]
 * 반환: 이번 프레임에 일어난 일 ('start' | 'crash' | null)
 */
export function stepFlight(s, input, dt) {
  if (s.phase === 'crashed') return null;
  let event = null;

  // 속도: 스로틀이 정하는 목표 속도를 천천히 따라감 (관성)
  const targetSpeed = clamp(input.throttle, 0, 1) * F.maxSpeedMps;
  s.speed = approach(s.speed, targetSpeed, F.accelerationPerS, dt);
  // 접지 상태에서 스로틀 0이면 자동 브레이크
  if (s.onGround && input.throttle <= 0) s.speed = Math.max(0, s.speed - F.autoBrakeMps2 * dt);
  if (s.speed < 0.01 && targetSpeed === 0) s.speed = 0;

  // 대기 → 움직이기 시작한 순간 (2단계에서 타이머 시작 지점)
  if (s.phase === 'ready') {
    if (s.speed <= 0) return null;
    s.phase = 'flying';
    event = 'start';
  }

  const canFly = s.speed >= F.takeoffSpeedMps;

  // 롤/피치: 입력이 정하는 목표 각도를 따라감
  const targetBank = s.onGround ? 0 : input.roll * F.maxBankDeg * DEG;
  let targetPitch = input.pitch * F.maxPitchDeg * DEG;
  if (s.onGround) targetPitch = canFly ? Math.max(0, targetPitch) : 0; // 땅에선 아래로 못 숙이고, 느리면 못 듦
  s.bank  = approach(s.bank,  targetBank,  F.bankResponsePerS,  dt);
  s.pitch = approach(s.pitch, targetPitch, F.pitchResponsePerS, dt);

  // 선회: 기울인 만큼 자동으로 방향이 돈다 (뱅크 선회)
  if (s.onGround) {
    s.heading -= input.roll * F.groundSteerDegPerS * DEG * dt * Math.min(1, s.speed / 5);  // 바퀴 조향 (멈춰 있으면 안 돎)
  } else {
    s.heading -= Math.sin(s.bank) / Math.sin(F.maxBankDeg * DEG) * F.turnRateDegPerS * DEG * dt;
  }

  // 이동: 기수 방향 단위벡터 × 속도 × 시간
  const cp = Math.cos(s.pitch);
  s.pos.x += -Math.sin(s.heading) * cp * s.speed * dt;
  s.pos.y +=  Math.sin(s.pitch)        * s.speed * dt;
  s.pos.z += -Math.cos(s.heading) * cp * s.speed * dt;

  // 실속: 이륙 속도보다 느리면 가라앉음
  if (!s.onGround && !canFly) s.pos.y -= (F.takeoffSpeedMps - s.speed) * F.sinkPerMissingSpeed * dt;

  // 땅과의 접촉 (활주로 밖 판정·착륙 판정은 2~3단계에서)
  if (s.pos.y <= F.planeGroundYM) {
    if (!s.onGround) {
      const tooSteep = s.pitch < -F.crashPitchDeg * DEG || Math.abs(s.bank) > F.crashBankDeg * DEG;
      if (tooSteep) { s.phase = 'crashed'; s.speed = 0; event = 'crash'; }
    }
    s.pos.y = F.planeGroundYM;
    s.onGround = true;
    s.pitch = Math.max(0, s.pitch);
  } else if (s.pos.y > F.planeGroundYM + 0.3) {
    s.onGround = false;
  }
  return event;
}
