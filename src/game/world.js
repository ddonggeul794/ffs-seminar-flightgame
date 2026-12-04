// 공항·활주로 데이터와 좌표 계산
// 좌표: 북 = -Z, 동 = +X [m]. 나침반 방향 b(북=0°, 시계방향) ↔ 비행 모델 heading = -b (반시계, 0 = -Z)
import airportsData from '../../config/airports.json';
import gameplay from '../../config/gameplay.json';

const W = gameplay.world;
const DEG = Math.PI / 180;

export const compassToHeading = deg => -deg * DEG;
export const headingToCompass = h => ((-h / DEG) % 360 + 360) % 360;

// 나침반 방향 b의 단위벡터 (앞 dir, 오른쪽 right) — XZ 평면
function axes(bearingDeg) {
  const b = bearingDeg * DEG;
  return { dir: { x: Math.sin(b), z: -Math.cos(b) }, right: { x: Math.cos(b), z: Math.sin(b) } };
}

function buildAirport(a) {
  let { x, z } = a;
  if (x == null || z == null) {
    // 거리: distanceM이 있으면 그대로, 없으면 목표 시간에서 거꾸로 계산 (명세 5.1)
    const dist = a.distanceM ?? W.cruiseSpeedMps * Math.max(0, a.targetTimeSec - W.takeoffLandingAllowanceSec);
    const { dir } = axes(a.bearingDeg);
    x = Math.round(dir.x * dist);
    z = Math.round(dir.z * dist);
  }
  return { ...a, x, z, ...axes(a.runwayHeading) };
}

export const origin = buildAirport(airportsData.origin);
export const destinations = airportsData.destinations.map(buildAirport);
export const allAirports = [origin, ...destinations];
export const airportById = id => allAirports.find(a => a.id === id);
export const isOpen = id => W.openDestinations.includes(id);
/** 지금 단계에서 실제로 깔리는 활주로 (서울 + 열린 목적지) */
export const activeAirports = () => allAirports.filter(a => a === origin || isOpen(a.id));

/** 점 (px, pz)를 활주로 기준 좌표로: along = 활주로 방향 거리, across = 오른쪽 거리 [m] */
export function runwayLocal(a, px, pz) {
  const dx = px - a.x, dz = pz - a.z;
  return { along: dx * a.dir.x + dz * a.dir.z, across: dx * a.right.x + dz * a.right.z };
}

export function onRunway(a, px, pz) {
  const { along, across } = runwayLocal(a, px, pz);
  return Math.abs(along) <= a.runwayLength / 2 && Math.abs(across) <= a.runwayWidth / 2;
}

/** (px, pz)가 올라가 있는 활주로 (없으면 null) */
export function runwayAt(px, pz) {
  return activeAirports().find(a => onRunway(a, px, pz)) ?? null;
}

/** 출발 위치: 서울 활주로 시작 끝에서 startOffsetM 안쪽, 활주로 방향을 봄 */
export function startPose() {
  const back = origin.runwayLength / 2 - W.startOffsetM;
  return { x: origin.x - origin.dir.x * back, z: origin.z - origin.dir.z * back, heading: compassToHeading(origin.runwayHeading) };
}

/** 두 방향 차이 [°] (0~180) */
export function angleDiffDeg(a, b) {
  const d = Math.abs(((a - b) % 360 + 540) % 360 - 180);
  return d;
}

/**
 * 착륙 진입 정보: 서울에서 오는 방향에 맞는 활주로 끝을 고름 (양방향 착륙 허용)
 * 반환: landDir = 착륙하며 굴러갈 방향 단위벡터, threshold = 접지 시작점, compass = 착륙 방향 [°]
 */
export function approachInfo(a) {
  const toDest = { x: a.x - origin.x, z: a.z - origin.z };
  const sign = toDest.x * a.dir.x + toDest.z * a.dir.z >= 0 ? 1 : -1;
  const landDir = { x: a.dir.x * sign, z: a.dir.z * sign };
  const back = a.runwayLength / 2;
  return {
    landDir,
    threshold: { x: a.x - landDir.x * back, z: a.z - landDir.z * back },
    compass: (a.runwayHeading + (sign > 0 ? 0 : 180)) % 360,
  };
}
