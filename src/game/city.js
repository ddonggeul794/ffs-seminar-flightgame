// 세계 생성: 청크 단위 시드 기반 결정적 생성 (명세 5.2) + 충돌 검사용 색인 (5.6)
// 장애물 종류
//   상자(건물) { type:'box', minX, maxX, minZ, maxZ, h, color, high }   바닥 y=0 [m]
//   원뿔(산)   { type:'cone', x, z, r, h, minX, maxX, minZ, maxZ }
// 같은 청크 좌표 → 항상 같은 결과. 청크를 어떤 순서로 불러와도 같음 (블록·청크마다 따로 시드)
import { hashSeed, makeRng } from './rng.js';
import { runwayLocal, activeAirports } from './world.js';
import { landAt } from './terrain.js';
import gameplay from '../../config/gameplay.json';

const C = gameplay.city;
const T = gameplay.terrain;
const W = gameplay.world;
const S = W.chunkSizeM;
const STEP = C.blockM + C.streetM;   // 블록 격자 간격 [m] (세계 원점 기준 고정 격자)

/**
 * 활주로 보호 구역까지의 거리 [m]. 0 이하면 보호 구역 안 (건물·산·고리 금지)
 * 보호 구역 = 활주로 + 옆 여유(sideClearM) ∪ 양 끝 진입로(폭 corridorHalfWidthM × 2, 길이 corridorLengthM)
 */
function clearanceFrom(a, x, z) {
  const { along, across } = runwayLocal(a, x, z);
  const halfL = a.runwayLength / 2;
  const dSide = Math.max(Math.abs(along) - halfL, Math.abs(across) - (a.runwayWidth / 2 + C.sideClearM));
  const dCorr = Math.max(Math.abs(along) - (halfL + C.corridorLengthM), Math.abs(across) - C.corridorHalfWidthM);
  return Math.min(dSide, dCorr);
}
export function clearance(x, z) {
  let d = Infinity;
  for (const a of activeAirports()) d = Math.min(d, clearanceFrom(a, x, z));
  return d;
}
function nearestAirportDist(x, z) {
  let d = Infinity;
  for (const a of activeAirports()) d = Math.min(d, Math.hypot(x - a.x, z - a.z));
  return d;
}

/** 블록 하나 (bi, bj)의 건물들 → out에 추가 */
function generateBlock(bi, bj, out) {
  const cx = bi * STEP + STEP / 2, cz = bj * STEP + STEP / 2;   // 블록 중심
  if (!landAt(cx, cz)) return;
  const distC = nearestAirportDist(cx, cz);
  const inCity = distC <= C.radiusM;
  const r = Array.from({ length: 8 }, makeRng(hashSeed(W.seed, 'blk', bi, bj)));
  // 도시: 가장자리로 갈수록 듬성듬성. 도시 밖 육지: 아주 드문 낮은 집
  const fill = inCity ? C.fillChance * (1 - 0.6 * (distC / C.radiusM)) : T.sparseHouseChance;
  if (r[0] > fill) return;

  const half = C.blockM / 2;
  const split = r[1] < 0.5;
  const lots = split
    ? [[-half, 0, -half, 0], [0, half, -half, 0], [-half, 0, 0, half], [0, half, 0, half]]
    : [[-half, half, -half, half]];
  const high = inCity && r[6] < C.highRiseChance * (1 - distC / C.radiusM * 0.7);
  lots.forEach(([x0, x1, z0, z1], k) => {
    const rr = (r[2 + k] * 9301 + 0.137) % 1;   // 블록 난수에서 필지별 값 파생
    if (split && rr < 0.25) return;
    const inset = 3 + rr * 5;                    // 필지 안쪽 여백 [m]
    const b = { type: 'box', minX: cx + x0 + inset, maxX: cx + x1 - inset, minZ: cz + z0 + inset, maxZ: cz + z1 - inset };
    // 네 모서리 중 보호 구역에 가장 가까운 거리로 높이 제한
    const d = Math.min(clearance(b.minX, b.minZ), clearance(b.maxX, b.minZ), clearance(b.minX, b.maxZ), clearance(b.maxX, b.maxZ));
    if (d <= 0) return;
    const cap = C.heightCapBaseM + C.heightCapSlope * d;
    let h = high ? C.highMinM + (C.highMaxM - C.highMinM) * rr * rr
                 : C.lowMinM + (C.lowMaxM - C.lowMinM) * rr;
    h = Math.min(h, cap);
    if (h < C.lowMinM * 0.6) return;
    b.h = Math.round(h);
    b.color = high ? 0.55 + r[7] * 0.15 : 0.06 + r[7] * 0.08;   // HSL hue: 빌딩은 푸른 톤, 주택은 따뜻한 톤
    b.high = high;
    out.push(b);
  });
}

/** 청크 하나 생성 */
function generateChunk(cx, cz) {
  const out = [];
  const x0 = cx * S, z0 = cz * S;
  // 중심이 이 청크 안에 있는 블록들
  for (let bi = Math.ceil((x0 - STEP / 2) / STEP); bi * STEP + STEP / 2 < x0 + S; bi++) {
    for (let bj = Math.ceil((z0 - STEP / 2) / STEP); bj * STEP + STEP / 2 < z0 + S; bj++) {
      generateBlock(bi, bj, out);
    }
  }
  // 산: 도시와 활주로 진입로에서 먼 육지에만. 반지름이 청크 크기보다 작아서 인접 청크 검사로 충분
  const rand = makeRng(hashSeed(W.seed, 'mt', cx, cz));
  if (rand() < T.mountainChancePerChunk) {
    const mx = x0 + rand() * S, mz = z0 + rand() * S;
    const r = T.mountainMinRadiusM + rand() * (T.mountainMaxRadiusM - T.mountainMinRadiusM);
    const h = T.mountainMinHeightM + rand() * (T.mountainMaxHeightM - T.mountainMinHeightM);
    if (landAt(mx, mz) && nearestAirportDist(mx, mz) > T.mountainAirportClearM + r && clearance(mx, mz) > r) {
      out.push({ type: 'cone', x: mx, z: mz, r, h, minX: mx - r, maxX: mx + r, minZ: mz - r, maxZ: mz + r, seed: rand() });
    }
  }
  return out;
}

// 청크 캐시: "cx,cz" → 장애물 목록. 멀어진 청크는 지움 (다시 와도 똑같이 생성되므로)
const cache = new Map();
const KEEP_RADIUS_CHUNKS = Math.ceil(W.chunkLoadRadiusM / S) + 4;

export function getChunk(cx, cz) {
  const key = cx + ',' + cz;
  let c = cache.get(key);
  if (!c) { c = generateChunk(cx, cz); cache.set(key, c); }
  return c;
}

export const chunkOf = v => Math.floor(v / S);

/** 비행기에서 먼 청크 캐시 정리 */
export function pruneChunks(x, z) {
  const pcx = chunkOf(x), pcz = chunkOf(z);
  for (const key of cache.keys()) {
    const [cx, cz] = key.split(',').map(Number);
    if (Math.abs(cx - pcx) > KEEP_RADIUS_CHUNKS || Math.abs(cz - pcz) > KEEP_RADIUS_CHUNKS) cache.delete(key);
  }
}

/** 멀티: 여러 비행기 중 어느 것에서도 먼 청크만 지움 (points = [{ x, z }]) */
export function pruneChunksAround(points) {
  const cs = points.map(p => [chunkOf(p.x), chunkOf(p.z)]);
  for (const key of cache.keys()) {
    const [cx, cz] = key.split(',').map(Number);
    if (cs.every(([pcx, pcz]) => Math.abs(cx - pcx) > KEEP_RADIUS_CHUNKS || Math.abs(cz - pcz) > KEEP_RADIUS_CHUNKS)) cache.delete(key);
  }
}

/** 충돌·레이더용 색인 (기존 인터페이스 유지) */
const worldIndex = {
  /** (x, z)가 있는 청크 + 인접 8청크의 장애물 */
  near(x, z) {
    const cx = chunkOf(x), cz = chunkOf(z);
    const res = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) res.push(...getChunk(cx + i, cz + j));
    return res;
  },
  /** 반경 안 청크의 장애물 (레이더용) */
  within(x, z, radiusM) {
    const n = Math.ceil(radiusM / S);
    const cx = chunkOf(x), cz = chunkOf(z);
    const res = [];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) res.push(...getChunk(cx + i, cz + j));
    return res;
  },
};
export function getWorldBuildings() { return worldIndex; }
