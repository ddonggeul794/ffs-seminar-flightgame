// 아케이드 비행 모델 (명세 5.3). 물리만 담당하고, 착륙·충돌 판정은 run.js에서 한다
// 좌표: 앞 = -Z, 위 = +Y, 오른쪽 = +X. 길이 [m], 속도 [m/s], 각도 [rad]
import gameplay from '../../config/gameplay.json';

const F = gameplay.flight;
const DEG = Math.PI / 180;

export function createFlightState() {
  return {
    frozen: true,     // true면 움직이지 않음 (대기 전·게임 오버·착륙 완료)
    pos: { x: 0, y: F.planeGroundYM, z: 0 },
    heading: 0,       // 진행 방향(요) [rad]. 0 = -Z, + = 왼쪽으로 돈 방향
    bank: 0,          // 기울기(롤) [rad]. + = 오른쪽
    pitch: 0,         // 기수 각도 [rad]. + = 위
    speed: 0,         // 진행 속도 [m/s]
    vy: 0,            // 수직 속도 [m/s]. + = 상승
    onGround: true,
    speedMul: 1,      // 최고 속도 배율 (부스터 > 1, 역부스터 < 1)
    controlMul: 1,    // 조종 반응 배율 (역부스터 < 1)
  };
}

export function placeFlight(s, x, z, heading) {
  s.pos.x = x; s.pos.y = F.planeGroundYM; s.pos.z = z;
  s.heading = heading; s.bank = 0; s.pitch = 0; s.speed = 0; s.vy = 0;
  s.onGround = true;
  s.speedMul = 1; s.controlMul = 1;
  s.frozen = false;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/**
 * 고도별 최고 속도 [m/s]: 낮게 날수록 빠름 (위험한 저공비행 = 더 빠른 기록)
 * altM = 지면 위 높이 [m]. fullSpeedBelowM 이하 → maxSpeedMps 그대로
 * 그 위로는 직선으로 줄어 맵에서 가장 높은 건물 높이(city.highMaxM)에서 speedAtTallestBuildingMps가 되고,
 * 더 높이 가도 같은 기울기로 계속 줄어듦. 단 실속하지 않게 minAirSpeedMps 아래로는 안 내려감
 */
const TALLEST_M = gameplay.city.highMaxM;
const SPEED_DROP_PER_M = (F.maxSpeedMps - F.speedAtTallestBuildingMps) / (TALLEST_M - F.fullSpeedBelowM);   // [m/s per m]
export function maxSpeedAt(altM) {
  const v = F.maxSpeedMps - SPEED_DROP_PER_M * Math.max(0, altM - F.fullSpeedBelowM);
  return Math.max(F.minAirSpeedMps, v);
}
// 목표값을 일정 빠르기 rate [1/s]로 따라감
const approach = (cur, target, rate, dt) => cur + (target - cur) * Math.min(1, rate * dt);

/**
 * 한 프레임 진행. input: { roll, pitch, throttle }, dt [s]
 * 반환: 이번 프레임의 사건 — null | { type: 'touchdown', sinkMps, pitch, bank } | { type: 'liftoff' }
 */
export function stepFlight(s, input, dt) {
  if (s.frozen) return null;

  // 속도: 스로틀이 정하는 목표 속도를 천천히 따라감 (관성)
  const throttle = clamp(input.throttle, 0, 1);
  // 스로틀 100%여도 지금 고도의 최고 속도까지만. 높이 올라가면 관성으로 천천히 줄어듦
  s.speed = approach(s.speed, throttle * maxSpeedAt(s.pos.y - F.planeGroundYM) * s.speedMul, F.accelerationPerS, dt);
  // 접지 상태에서 스로틀 0이면 자동 브레이크
  if (s.onGround && throttle <= 0) s.speed = Math.max(0, s.speed - F.autoBrakeMps2 * dt);
  if (throttle <= 0 && s.speed < 0.05) s.speed = 0;

  const canFly = s.speed >= F.takeoffSpeedMps;

  // 롤/피치: 입력이 정하는 목표 각도를 따라감
  const targetBank = s.onGround ? 0 : input.roll * F.maxBankDeg * DEG;
  let targetPitch = input.pitch * F.maxPitchDeg * DEG;
  if (s.onGround) targetPitch = canFly ? Math.max(0, targetPitch) : 0; // 땅에선 아래로 못 숙이고, 느리면 못 듦
  // 역부스터 중엔 controlMul만큼 반응이 느려짐 (조종 둔화)
  s.bank  = approach(s.bank,  targetBank,  F.bankResponsePerS  * s.controlMul, dt);
  s.pitch = approach(s.pitch, targetPitch, F.pitchResponsePerS * s.controlMul, dt);

  // 선회: 기울인 만큼 자동으로 방향이 돈다 (뱅크 선회)
  if (s.onGround) {
    s.heading -= input.roll * F.groundSteerDegPerS * DEG * dt * Math.min(1, s.speed / 5);  // 바퀴 조향 (멈춰 있으면 안 돎)
  } else {
    s.heading -= Math.sin(s.bank) / Math.sin(F.maxBankDeg * DEG) * F.turnRateDegPerS * DEG * dt;
  }

  // 이동: 기수 방향 단위벡터 × 속도 × 시간
  const prevY = s.pos.y;
  const cp = Math.cos(s.pitch);
  s.pos.x += -Math.sin(s.heading) * cp * s.speed * dt;
  s.pos.y +=  Math.sin(s.pitch)        * s.speed * dt;
  s.pos.z += -Math.cos(s.heading) * cp * s.speed * dt;

  // 실속: 이륙 속도보다 느리면 가라앉음
  if (!s.onGround && !canFly) s.pos.y -= (F.takeoffSpeedMps - s.speed) * F.sinkPerMissingSpeed * dt;
  s.vy = dt > 0 ? (s.pos.y - prevY) / dt : 0;

  // 땅과의 접촉
  let event = null;
  if (s.pos.y <= F.planeGroundYM) {
    if (!s.onGround) event = { type: 'touchdown', sinkMps: -s.vy, pitch: s.pitch, bank: s.bank };  // 땅에 눌리기 전 자세
    s.pos.y = F.planeGroundYM;
    s.vy = 0;
    s.onGround = true;
    s.pitch = Math.max(0, s.pitch);
  } else if (s.pos.y > F.planeGroundYM + 0.3) {
    if (s.onGround) event = { type: 'liftoff' };
    s.onGround = false;
  }
  return event;
}
