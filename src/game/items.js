// 멀티 아이템 3종 (멀티 명세 7.2): 이름·아이콘. Three.js 없이 쓸 수 있게 따로 둠 (폰 컨트롤러도 씀)
//   ice       얼음      : 나를 뺀 사람 중 도착지점에 가장 가까운 사람을 iceS초 제자리에 멈춤
//   boost     부스터    : 나, itemBoostS초 동안 속도 +itemBoostBonus
//   lookThere 저길보세요 : 나를 뺀 사람 중 도착지점에 가장 가까운 사람의 기수를 그 자리에서 반대로
export const ITEMS = {
  ice:       { name: '얼음',       icon: '🧊', targetsOther: true },
  boost:     { name: '부스터',     icon: '😇', targetsOther: false },
  lookThere: { name: '저길보세요', icon: '😈', targetsOther: true },
};
export const ITEM_IDS = Object.keys(ITEMS);
export const itemLabel = id => ITEMS[id] ? `${ITEMS[id].icon} ${ITEMS[id].name}` : '';

/** weights = { ice: 1, ... } 비율로 하나 고르기 */
export function pickItem(weights, rand = Math.random) {
  const ids = ITEM_IDS.filter(id => (weights[id] ?? 0) > 0);
  const total = ids.reduce((s, id) => s + weights[id], 0);
  let r = rand() * total;
  for (const id of ids) if ((r -= weights[id]) < 0) return id;
  return ids[ids.length - 1] ?? 'boost';
}
