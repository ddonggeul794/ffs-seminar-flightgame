// 육지/바다 지도 (명세 5.2): 국내 경로는 육지, 일본·북미 경로는 대부분 바다
// 모양은 공항 좌표를 기준으로 만든다 → 순항 속도(목적지 거리)를 바꿔도 공항이 바다에 빠지지 않음
import { allAirports, airportById } from './world.js';
import gameplay from '../../config/gameplay.json';

const T = gameplay.terrain;
const MAINLAND = ['seoul', 'incheon', 'daejeon', 'gwangju', 'busan'].map(airportById);
const JAPAN = ['tokyo'].map(airportById);
const NA = ['vancouver', 'la', 'dallas'].map(airportById);

// 한반도: 본토 공항들을 감싸는 상자 + 여유, 북쪽으로는 대륙까지 쭉
const korea = {
  minX: Math.min(...MAINLAND.map(a => a.x)) - T.koreaMarginM,
  maxX: Math.max(...MAINLAND.map(a => a.x)) + T.koreaMarginM,
  maxZ: Math.max(...MAINLAND.map(a => a.z)) + T.koreaSouthCoastMarginM,
};
const jeju = airportById('jeju');
const japanC = { x: JAPAN[0].x, z: JAPAN[0].z };
const naCoastX = Math.min(...NA.map(a => a.x)) - T.naCoastMarginM;

/** 해안선을 자연스럽게: 좌표를 조금 흔든 뒤 모양 검사 */
function wobble(x, z) {
  const w = T.coastWobbleM;
  return {
    x: x + w * (0.6 * Math.sin(z / 1300) + 0.4 * Math.sin(z / 410 + x / 900)),
    z: z + w * (0.6 * Math.sin(x / 1500) + 0.4 * Math.sin(x / 530 - z / 800)),
  };
}

/** (x, z)가 육지인가 */
export function landAt(x, z) {
  // 공항 주변은 항상 육지 (도시 구역). 제주는 섬 모양(아래)으로만 → 본토와 바다로 떨어지게
  for (const a of allAirports) {
    if (a === jeju) continue;
    const dx = x - a.x, dz = z - a.z;
    if (dx * dx + dz * dz < T.airportLandRadiusM ** 2) return true;
  }
  const p = wobble(x, z);
  if (p.x > korea.minX && p.x < korea.maxX && p.z < korea.maxZ) return true;              // 한반도
  if (Math.hypot(p.x - jeju.x, p.z - jeju.z) < T.jejuIslandRadiusM) return true;           // 제주도
  const jx = (p.x - japanC.x) / T.japanHalfWidthM, jz = (p.z - japanC.z) / T.japanHalfLengthM;
  if (jx * jx + jz * jz < 1) return true;                                                   // 일본 (세로로 긴 섬)
  if (p.x > naCoastX + 900 * Math.sin(p.z / 6000)) return true;                             // 북미 서해안
  return false;
}
