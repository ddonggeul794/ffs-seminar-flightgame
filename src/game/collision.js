// 충돌 판정: 비행기 구 몇 개 vs 건물 상자(AABB). 물리 엔진 없이 닿았는지만 본다 (명세 5.6)
import gameplay from '../../config/gameplay.json';

const SPHERES = gameplay.collision.spheres;

/** 비행기 기준 좌표 → 세계 좌표. 회전 순서는 화면(three.js 'YXZ')과 같게: 롤(Z) → 피치(X) → 요(Y) */
function toWorld(f, [lx, ly, lz]) {
  const r = -f.bank, p = f.pitch, y = f.heading;
  // 롤: Z축 회전
  let x1 = lx * Math.cos(r) - ly * Math.sin(r);
  let y1 = lx * Math.sin(r) + ly * Math.cos(r);
  let z1 = lz;
  // 피치: X축 회전
  const y2 = y1 * Math.cos(p) - z1 * Math.sin(p);
  const z2 = y1 * Math.sin(p) + z1 * Math.cos(p);
  // 요: Y축 회전
  const x3 = x1 * Math.cos(y) + z2 * Math.sin(y);
  const z3 = -x1 * Math.sin(y) + z2 * Math.cos(y);
  return { x: f.pos.x + x3, y: f.pos.y + y2, z: f.pos.z + z3 };
}

/** 구와 상자가 겹치나: 상자 안에서 구 중심에 가장 가까운 점까지 거리 < 반지름 */
function sphereHitsBox(c, rad, b) {
  const qx = Math.max(b.minX, Math.min(c.x, b.maxX));
  const qy = Math.max(0, Math.min(c.y, b.h));
  const qz = Math.max(b.minZ, Math.min(c.z, b.maxZ));
  const dx = c.x - qx, dy = c.y - qy, dz = c.z - qz;
  return dx * dx + dy * dy + dz * dz < rad * rad;
}

/** 부딪힌 건물 (없으면 null). 비행기 청크 + 인접 청크 건물만 검사 */
export function hitBuilding(f, index) {
  const near = index.near(f.pos.x, f.pos.z);
  if (!near.size) return null;
  const spheres = SPHERES.map(([x, y, z, r]) => ({ c: toWorld(f, [x, y, z]), r }));
  for (const b of near) {
    for (const s of spheres) if (sphereHitsBox(s.c, s.r, b)) return b;
  }
  return null;
}

/** 가장 가까운 건물 옆면까지 수평 거리와 그 건물 높이 — 근접 경고용 */
export function nearestBuilding(f, index) {
  let best = null, bestD = Infinity;
  for (const b of index.near(f.pos.x, f.pos.z)) {
    if (f.pos.y > b.h + 30) continue;
    const dx = Math.max(b.minX - f.pos.x, 0, f.pos.x - b.maxX);
    const dz = Math.max(b.minZ - f.pos.z, 0, f.pos.z - b.maxZ);
    const d = Math.hypot(dx, dz);
    if (d < bestD) { bestD = d; best = b; }
  }
  return best ? { building: best, distM: bestD } : null;
}
