// 고리 (명세 5.8): 청크와 같은 시드로 결정적 배치. 위치·고도는 경로와 무관하게 고정(낮은 고도에 더 많이), 방향만 목적지를 바라봄
// 고리 { id, x, y, z, bearing, nx, nz }  — y = 고리 중심 높이 [m] (지면 0), (nx, nz) = 고리 면의 법선(목적지 쪽)
// 통과 판정은 고리 면을 지나간 순간 그 점이 고리 안쪽(반지름 이내)인지로 본다. 고리 자체와 부딪혀도 충돌은 아님
import { hashSeed, makeRng } from './rng.js';
import { getChunk, chunkOf, clearance } from './city.js';
import { activeAirports, airportById } from './world.js';
import gameplay from '../../config/gameplay.json';

const RG = gameplay.rings;
const W = gameplay.world;
const S = W.chunkSizeM;

let dest = null;          // 지금 경로의 목적지 공항 (고리 방향 계산용)
const cache = new Map();  // "cx,cz" → 고리 목록 (0개 또는 1개)

/** 경로가 바뀌면 고리 방향이 바뀌므로 캐시를 비움 */
export function setRingDestination(destId) {
  const a = destId ? airportById(destId) : null;
  if (a === dest) return;
  dest = a;
  cache.clear();
}

export function getRings(cx, cz) {
  const key = cx + ',' + cz;
  let r = cache.get(key);
  if (!r) {
    if (cache.size > 6000) cache.clear();   // 아주 긴 비행에서 메모리 정리 (다시 만들어도 같은 결과)
    r = generate(cx, cz);
    cache.set(key, r);
  }
  return r;
}

function generate(cx, cz) {
  // 시드에 목적지를 넣지 않음 → 어느 경로에서도 같은 자리에 고리가 있음
  const rand = makeRng(hashSeed(W.seed, 'ring', cx, cz));
  if (rand() >= RG.chancePerChunk) return [];
  const x = (cx + rand()) * S, z = (cz + rand()) * S;
  const y = RG.minAltM + Math.pow(rand(), RG.altitudeSkew) * (RG.maxAltM - RG.minAltM);   // 아래쪽에 더 많이
  const R = RG.radiusM;

  // 이착륙 방해 금지: 공항 근처·활주로 보호 구역(진입로 포함)에는 두지 않음
  for (const a of activeAirports()) if (Math.hypot(x - a.x, z - a.z) < RG.airportClearM) return [];
  if (clearance(x, z) <= R + RG.obstacleMarginM) return [];

  // 건물·산과 겹치거나 너무 붙은 고리는 뺌 (상자 범위 + 여유로 넉넉하게 검사)
  const m = R + RG.obstacleMarginM;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    for (const o of getChunk(cx + i, cz + j)) {
      if (x < o.minX - m || x > o.maxX + m || z < o.minZ - m || z > o.maxZ + m) continue;
      if (y - R < o.h + RG.obstacleMarginM) return [];
    }
  }

  // 목적지를 바라보게 (나침반 방향 [°], 북=0 시계방향)
  const bearing = dest ? Math.atan2(dest.x - x, -(dest.z - z)) * 180 / Math.PI : 0;
  const b = bearing * Math.PI / 180;
  return [{ id: `${cx},${cz}`, x, y, z, bearing, nx: Math.sin(b), nz: -Math.cos(b) }];
}

/** 반경 안 청크의 고리 (레이더용) */
export function ringsWithin(x, z, radiusM) {
  const n = Math.ceil(radiusM / S), pcx = chunkOf(x), pcz = chunkOf(z);
  const res = [];
  for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) res.push(...getRings(pcx + i, pcz + j));
  return res;
}

/**
 * prev → cur 로 움직이는 동안 지나간 고리 (없으면 null). collected = 이미 통과한 고리 id 집합
 * 고리 면(법선 n)의 앞뒤가 바뀐 순간의 교차점이 중심에서 반지름 안이면 통과. 양쪽 어느 방향으로 지나가도 인정
 */
export function ringPassed(prev, cur, collected) {
  const pcx = chunkOf(cur.x), pcz = chunkOf(cur.z);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    for (const r of getRings(pcx + i, pcz + j)) {
      if (collected.has(r.id)) continue;
      const s0 = (prev.x - r.x) * r.nx + (prev.z - r.z) * r.nz;
      const s1 = (cur.x - r.x) * r.nx + (cur.z - r.z) * r.nz;
      if ((s0 > 0) === (s1 > 0) || s0 === s1) continue;
      const t = s0 / (s0 - s1);
      const px = prev.x + (cur.x - prev.x) * t, py = prev.y + (cur.y - prev.y) * t, pz = prev.z + (cur.z - prev.z) * t;
      if (Math.hypot(px - r.x, py - r.y, pz - r.z) <= RG.radiusM) return r;
    }
  }
  return null;
}
