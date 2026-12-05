// 고정 시간 간격 물리 (멀티 명세 8장 성능, M0)
// 화면 프레임 길이와 상관없이 물리는 항상 같은 간격(fixedStepS)으로 진행 → 프레임이 떨어져도 비행이 실제 시간과 맞음
// 화면에는 직전 단계와 이번 단계 사이를 섞은 자세(pose)를 그려서 고주사율 모니터에서도 끊기지 않게 함

/**
 * advance(dt, step): 이번 프레임 시간 dt [s]만큼 쌓고, 쌓인 만큼 step(fixedStepS)을 여러 번 부름
 * 반환 = 섞기 비율 alpha (0~1, 마지막 단계 뒤로 얼마나 지났나)
 */
export function createFixedStep({ fixedStepS, maxFrameS }) {
  let acc = 0;
  return {
    advance(dt, step) {
      acc += Math.min(Math.max(0, dt), maxFrameS);
      while (acc >= fixedStepS) {
        acc -= fixedStepS;
        step(fixedStepS);
      }
      return acc / fixedStepS;
    },
  };
}

/** 그리기에 필요한 비행 상태만 복사 (scene.render·snapCamera가 쓰는 값) */
export function capturePose(flight, out = { pos: { x: 0, y: 0, z: 0 } }) {
  out.pos.x = flight.pos.x; out.pos.y = flight.pos.y; out.pos.z = flight.pos.z;
  out.heading = flight.heading;
  out.pitch = flight.pitch;
  out.bank = flight.bank;
  out.speed = flight.speed;
  out.frozen = flight.frozen;
  return out;
}

/** a(직전 단계) → b(지금) 사이를 t만큼 섞은 자세. heading은 감기지 않고 이어지는 값이라 그대로 섞어도 됨 */
export function lerpPose(a, b, t, out) {
  const l = (x, y) => x + (y - x) * t;
  out.pos.x = l(a.pos.x, b.pos.x); out.pos.y = l(a.pos.y, b.pos.y); out.pos.z = l(a.pos.z, b.pos.z);
  out.heading = l(a.heading, b.heading);
  out.pitch = l(a.pitch, b.pitch);
  out.bank = l(a.bank, b.bank);
  out.speed = b.speed;
  out.frozen = b.frozen;
  return out;
}
