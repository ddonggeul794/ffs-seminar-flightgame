// 공항 주변 도시 생성 + 충돌 검사용 청크 색인 (명세 5.2, 5.6)
// 건물 = 축 정렬 상자 { minX, maxX, minZ, maxZ, h, color } [m]. 바닥은 y=0
import { hashSeed, makeRng } from './rng.js';
import { runwayLocal, activeAirports } from './world.js';
import gameplay from '../../config/gameplay.json';

const C = gameplay.city;
const W = gameplay.world;

/**
 * 활주로 보호 구역까지의 거리 [m]. 0 이하면 보호 구역 안 (건물 금지)
 * 보호 구역 = 활주로 + 옆 여유(sideClearM) ∪ 양 끝 진입로(폭 corridorHalfWidthM × 2, 길이 corridorLengthM)
 */
function clearanceFrom(a, x, z) {
  const { along, across } = runwayLocal(a, x, z);
  const halfL = a.runwayLength / 2;
  // 활주로 옆 사각형
  const dSide = Math.max(Math.abs(along) - halfL, Math.abs(across) - (a.runwayWidth / 2 + C.sideClearM));
  // 진입로 사각형 (양 끝을 하나로: 활주로 중심에서 halfL + corridorLength까지)
  const dCorr = Math.max(Math.abs(along) - (halfL + C.corridorLengthM), Math.abs(across) - C.corridorHalfWidthM);
  return Math.min(dSide, dCorr);
}

/** 모든 열린 공항의 보호 구역 중 가장 가까운 것까지 거리 */
function clearance(x, z) {
  let d = Infinity;
  for (const a of activeAirports()) d = Math.min(d, clearanceFrom(a, x, z));
  return d;
}

/** 공항 하나의 도시 (같은 공항·시드 → 항상 같은 결과) */
export function generateCity(a) {
  const rand = makeRng(hashSeed(W.seed, 'city', a.id));
  const out = [];
  const step = C.blockM + C.streetM;
  const n = Math.ceil(C.radiusM / step);
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      // 난수는 칸마다 같은 개수만 뽑음 → 설정을 조금 바꿔도 다른 칸 배치가 통째로 흔들리지 않음
      const r = Array.from({ length: 8 }, rand);
      const cx = a.x + i * step, cz = a.z + j * step;
      const distC = Math.hypot(i * step, j * step);
      if (distC > C.radiusM) continue;
      // 가장자리로 갈수록 듬성듬성
      if (r[0] > C.fillChance * (1 - 0.6 * (distC / C.radiusM))) continue;

      // 블록 안에 건물 1~4채 (2×2로 나눠 일부만 채움)
      const half = C.blockM / 2;
      const split = r[1] < 0.5;
      const lots = split
        ? [[-half, 0, -half, 0], [0, half, -half, 0], [-half, 0, 0, half], [0, half, 0, half]]
        : [[-half, half, -half, half]];
      lots.forEach(([x0, x1, z0, z1], k) => {
        const rr = (r[2 + k] * 9301 + 0.137) % 1;   // 칸 난수에서 필지별 값 파생
        if (split && rr < 0.25) return;
        const inset = 3 + rr * 5;                    // 필지 안쪽 여백 [m]
        const b = {
          minX: cx + x0 + inset, maxX: cx + x1 - inset,
          minZ: cz + z0 + inset, maxZ: cz + z1 - inset,
        };
        // 건물 네 모서리 중 보호 구역에 가장 가까운 거리로 높이 제한 결정
        const d = Math.min(clearance(b.minX, b.minZ), clearance(b.maxX, b.minZ), clearance(b.minX, b.maxZ), clearance(b.maxX, b.maxZ));
        if (d <= 0) return;
        const cap = C.heightCapBaseM + C.heightCapSlope * d;
        const high = r[6] < C.highRiseChance * (1 - distC / C.radiusM * 0.7);
        let h = high ? C.highMinM + (C.highMaxM - C.highMinM) * rr * rr
                     : C.lowMinM + (C.lowMaxM - C.lowMinM) * rr;
        h = Math.min(h, cap);
        if (h < C.lowMinM * 0.6) return;             // 너무 낮게 깎이면 생략
        b.h = Math.round(h);
        b.color = high ? 0.55 + r[7] * 0.15 : 0.06 + r[7] * 0.08;   // 색상(HSL hue): 빌딩은 푸른 톤, 주택은 따뜻한 톤
        b.high = high;
        out.push(b);
      });
    }
  }
  return out;
}

/** 청크 색인: 청크 좌표 "cx,cz" → 그 청크에 걸친 건물 목록 */
export function createBuildingIndex(buildings) {
  const size = W.chunkSizeM;
  const map = new Map();
  for (const b of buildings) {
    for (let cx = Math.floor(b.minX / size); cx <= Math.floor(b.maxX / size); cx++) {
      for (let cz = Math.floor(b.minZ / size); cz <= Math.floor(b.maxZ / size); cz++) {
        const key = cx + ',' + cz;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(b);
      }
    }
  }
  return {
    buildings,
    /** (x, z)가 있는 청크 + 인접 8청크의 건물 */
    near(x, z) {
      const cx = Math.floor(x / size), cz = Math.floor(z / size);
      const res = new Set();
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const list = map.get((cx + i) + ',' + (cz + j));
        if (list) for (const b of list) res.add(b);
      }
      return res;
    },
  };
}

// 지금 단계의 세계: 열린 공항마다 도시 하나 (4단계에서 청크 단위 생성으로 확장)
let worldIndex = null;
export function getWorldBuildings() {
  if (!worldIndex) worldIndex = createBuildingIndex(activeAirports().flatMap(generateCity));
  return worldIndex;
}
