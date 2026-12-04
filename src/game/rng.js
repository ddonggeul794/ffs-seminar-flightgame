// 시드 기반 결정적 난수: 같은 시드 → 항상 같은 수열 (기록 경쟁의 공정성, 명세 5.2)

/** 문자열·숫자들을 32비트 해시로 */
export function hashSeed(...parts) {
  let h = 2166136261 >>> 0;   // FNV-1a
  for (const ch of parts.join('|')) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

/** mulberry32: 0 이상 1 미만 실수를 내는 함수 반환 */
export function makeRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
