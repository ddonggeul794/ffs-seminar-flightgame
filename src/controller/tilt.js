// 폰 기울기 → 화면 기준 롤/피치 [°] (기존 phone.html 계산을 그대로 옮김)
//
// deviceorientation의 beta/gamma(오일러각)는 각도가 커지면 값이 갑자기 뒤집히는 구간이 있어서
// 그대로 쓰지 않고, "위쪽(중력 반대) 방향 벡터"로 바꿔서 계산한다.
// 기기 좌표계 (세로 기준): x = 화면 오른쪽, y = 화면 위쪽, z = 화면에서 나를 향하는 쪽
// W3C 회전 순서 Z(alpha) → X(beta) → Y(gamma)로 위쪽 벡터를 기기 좌표로 나타내면
//   up = ( -cosβ·sinγ,  sinβ,  cosβ·cosγ )

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const wrap180 = a => ((a + 180) % 360 + 360) % 360 - 180;

export function createTilt(onUpdate) {
  const t = {
    absRoll: 0, absPitch: 0,     // 절대 기울기 [°]
    zeroRoll: 0, zeroPitch: 0,   // 영점 [°]
    have: false,                 // 센서 값이 한 번이라도 들어왔나
    needZero: true,              // 첫 값이 들어오면 자동으로 영점
    diag: { orientation: 0, motion: 0 },
    lastOrientationAt: -1e9,
  };

  function applyUp(dx, dy, dz) {
    // 가로 모드에서는 "화면의 오른쪽/위쪽"이 기기 축과 달라짐 → 화면 회전 각도에 맞춰 축 변환
    //   90° : 기기 윗부분이 왼쪽으로 간 가로,  270°: 오른쪽으로 간 가로
    let x, y;
    switch (screenAngle()) {
      case 90:  x = -dy; y =  dx; break;
      case 180: x = -dx; y = -dy; break;
      case 270: x =  dy; y = -dx; break;
      default:  x =  dx; y =  dy;
    }
    // 롤: 오른쪽이 내려가면 +.  피치: 화면 윗부분을 몸 쪽으로 당기면 +
    t.absRoll  = Math.asin(clamp(-x, -1, 1)) * R2D;
    t.absPitch = Math.atan2(y, dz) * R2D;
    t.have = true;
    if (t.needZero) { zero(); t.needZero = false; }
    onUpdate?.();
  }

  function onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    t.diag.orientation++;
    t.lastOrientationAt = performance.now();
    const b = e.beta * D2R, g = e.gamma * D2R;
    applyUp(-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g));
  }

  // 대체 경로: deviceorientation이 안 들어오면 가속도계의 중력 값(위쪽 방향)을 직접 사용
  function onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    t.diag.motion++;
    if (performance.now() - t.lastOrientationAt < 300) return;
    const n = Math.hypot(a.x, a.y, a.z);
    if (n < 1) return;
    applyUp(a.x / n, a.y / n, a.z / n);
  }

  function zero() { t.zeroRoll = t.absRoll; t.zeroPitch = t.absPitch; }

  return {
    state: t,
    zero,
    start() {
      addEventListener('deviceorientation', onOrientation);
      addEventListener('devicemotion', onMotion);
    },
    roll()  { return t.absRoll - t.zeroRoll; },
    pitch() { return wrap180(t.absPitch - t.zeroPitch); },
  };
}

export function screenAngle() {
  const a = (screen.orientation && screen.orientation.angle) ?? window.orientation ?? 0;
  return ((a % 360) + 360) % 360;
}

// 데드존: 작은 기울기는 0, 그 밖은 0부터 다시 시작하도록 이어 붙임 (경계에서 값이 튀지 않게) → -1~1
export function applyDeadzone(deg, deadzone, maxDeg) {
  const a = Math.abs(deg);
  if (a < deadzone) return 0;
  return Math.sign(deg) * Math.min((a - deadzone) / (maxDeg - deadzone), 1);
}
