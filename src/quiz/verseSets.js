// 구절 회차 (2026-12-05 사용자 요청)
//   예배·세미나: 날짜 YYMMDD (예: 261202 = 2026년 12월 2일). 기본 = 오늘 이전 가장 최근 날짜 (없으면 가장 가까운 앞날짜)
//   밀크: 화수 1, 2, ... (화면에는 "1화"). 기본 = 1화 (없으면 가장 작은 화)
// DB에는 set_label에 '261202' / '1'처럼 숫자 글자만 저장

export const isDateProgram = program => program === 'worship' || program === 'seminar';

/** 입력한 회차 글자를 저장용으로 바꿈. 잘못되면 null. "261202", "1화", "1" 등 */
export function normalizeSet(program, raw) {
  const s = String(raw ?? '').trim().replace(/\s+/g, '');
  if (isDateProgram(program)) {
    if (!/^\d{6}$/.test(s)) return null;
    const y = 2000 + +s.slice(0, 2), m = +s.slice(2, 4), d = +s.slice(4, 6);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? s : null;
  }
  const m = /^(\d{1,4})화?$/.exec(s);
  return m && +m[1] > 0 ? String(+m[1]) : null;
}

/** 회차 규칙 설명 (오류 문구용) */
export const setRule = program => isDateProgram(program) ? '날짜 6자리 (예: 261202)' : '화수 (예: 1화)';

/** 화면 표시: 예배 "26.12.02", 밀크 "1화" */
export function setName(program, label) {
  if (!label) return '회차 없음';
  return isDateProgram(program) ? `${label.slice(0, 2)}.${label.slice(2, 4)}.${label.slice(4, 6)}` : `${label}화`;
}

/** 목록 순서: 날짜는 최근 것 먼저, 밀크는 1화부터 */
export function sortSets(program, labels) {
  const a = [...new Set(labels)];
  return isDateProgram(program) ? a.sort((x, y) => y.localeCompare(x)) : a.sort((x, y) => +x - +y);
}

/** 기본 회차 (labels = 고를 수 있는 회차들). today는 Date */
export function defaultSet(program, labels, today = new Date()) {
  if (!labels.length) return null;
  if (isDateProgram(program)) {
    const p = n => String(n).padStart(2, '0');
    const t = `${p(today.getFullYear() % 100)}${p(today.getMonth() + 1)}${p(today.getDate())}`;
    const past = labels.filter(l => l <= t).sort((x, y) => y.localeCompare(x));
    return past[0] ?? [...labels].sort((x, y) => x.localeCompare(y))[0];
  }
  return labels.includes('1') ? '1' : [...labels].sort((x, y) => +x - +y)[0];
}
