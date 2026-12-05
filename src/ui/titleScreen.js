// 타이틀(처음) 화면: 배경 + 제목(HTML 텍스트) + 프로그램 배지 순환 + 싱글플레이·멀티플레이 버튼 + 위 오른쪽 순위 버튼
// 배지 순환 간격·순서·색은 config/gameplay.json의 title. 순환은 타이틀이 보일 때만 돌고, 닫으면 타이머 정리.
// 코스 선택 화면의 제목(#title)은 여기서 건드리지 않음 (고른 프로그램으로 고정 — 명세 그대로)
import './title.css';
import gameplay from '../../config/gameplay.json';

const CFG = gameplay.title;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

// 7세그먼트 숫자 (빨간 디지털 시계 "10"). 꺼진 칸도 희미하게 그려 진짜 시계처럼
const SEG = { a: [25, 5, 'h'], b: [45, 25, 'v'], c: [45, 65, 'v'], d: [25, 85, 'h'], e: [5, 65, 'v'], f: [5, 25, 'v'], g: [25, 45, 'h'] };
const DIGIT_ON = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function segPoints([cx, cy, dir], len = 34, t = 9) {
  const h = len / 2, w = t / 2;
  const pts = [[-h, 0], [-h + w, -w], [h - w, -w], [h, 0], [h - w, w], [-h + w, w]];
  return pts.map(([x, y]) => dir === 'h' ? `${cx + x},${cy + y}` : `${cx + y},${cy + x}`).join(' ');
}
function sevenSeg(digits) {
  // "1"은 오른쪽 두 칸만 쓰므로 폭을 좁혀(왼쪽 빈 칸 생략) 시계 숫자처럼 붙여 보이게
  let x = 0, body = '';
  for (const ch of digits) {
    const on = DIGIT_ON[ch] ?? '';
    const one = ch === '1';
    const segs = Object.entries(SEG).filter(([k]) => !one || 'bc'.includes(k)).map(([k, s]) =>
      `<polygon class="${on.includes(k) ? 'on' : 'off'}" points="${segPoints(s)}"/>`).join('');
    body += `<g transform="translate(${x - (one ? 36 : 0)} 0)">${segs}</g>`;
    x += one ? 22 : 54;
  }
  return `<svg class="tsDigits" viewBox="-4 0 ${x + 6} 90" aria-hidden="true"><g transform="skewX(-7) translate(6 0)">${body}</g></svg>`;
}

export function createTitleScreen({ onSingle, onMulti, onRank }) {
  const root = document.getElementById('titleScreen');
  const badge = document.getElementById('tsBadge');
  document.getElementById('tsDigitsSlot').outerHTML = sevenSeg('10');

  // 배지: 모든 글자를 같은 칸에 겹쳐 두고 지금 것만 보이게 → 폭은 가장 긴 글자 기준으로 고정
  badge.innerHTML = '<span class="tsBadgeFace">' + CFG.order.map(k =>
    `<span class="tsBadgeTxt" data-k="${k}">${CFG.badges[k].label}</span>`).join('') + '</span>';
  badge.style.setProperty('--anim', CFG.animMs + 'ms');

  let idx = 0, timer = null, swapTimer = null;
  function paint() {
    const k = CFG.order[idx], b = CFG.badges[k];
    badge.style.setProperty('--top', b.top);
    badge.style.setProperty('--bottom', b.bottom);
    badge.style.setProperty('--rim', b.rim);
    badge.querySelectorAll('.tsBadgeTxt').forEach(el => el.classList.toggle('on', el.dataset.k === k));
    badge.setAttribute('aria-label', b.label);
  }
  function next() {
    idx = (idx + 1) % CFG.order.length;
    if (reduceMotion.matches) { paint(); return; }
    // 줄어드는 도중(가장 작을 때) 글자·색을 바꾸고 튀어 오름
    badge.classList.remove('pop'); void badge.offsetWidth; badge.classList.add('pop');
    clearTimeout(swapTimer);
    swapTimer = setTimeout(paint, CFG.animMs * 0.4);
  }

  function show() {
    idx = 0; paint();
    root.classList.remove('hidden');
    clearInterval(timer);
    timer = setInterval(next, CFG.intervalMs);
  }
  function hide() {
    clearInterval(timer); clearTimeout(swapTimer);
    timer = swapTimer = null;
    badge.classList.remove('pop');
    root.classList.add('hidden');
  }
  const isOpen = () => !root.classList.contains('hidden');

  // 싱글·멀티는 타이틀을 걷고 넘어감. 순위는 타이틀 위에 겹쳐 열림 (닫으면 다시 타이틀)
  document.getElementById('tsSingle').onclick = () => { hide(); onSingle?.(); };
  document.getElementById('tsMulti').onclick = () => { hide(); onMulti?.(); };
  document.getElementById('tsRank').onclick = () => onRank?.();
  return { show, hide, isOpen };
}
