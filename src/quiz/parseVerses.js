// 운영자 구절 업로드 텍스트 해석 (명세 9장)
//   # 예배 261202  /  # 세미나 261130  /  # 밀크 1화   ← 프로그램 + 회차 전환 (예배·세미나 = 날짜 YYMMDD, 밀크 = 화수)
//   # 밀크1화_천국에 가는지 확인해보세요            ← 회차 뒤에 제목(선택). 띄어쓰기·_·-·: 로 구분, 붙여 써도 됨
//   요한복음 3:16 | 본문          ← 장절 | 본문
//   요한복음 3:16 | 본문 | 빈칸단어 | 오답1, 오답2, 오답3   ← B 유형(빈칸)용 확장 (선택)
// 빈 줄은 무시. 형식이 깨진 줄(| 없음, 칸 수, 모르는 프로그램)은 errors에 줄 번호와 이유를 남김
// 형식은 맞는데 내용이 틀린 줄(빈칸 단어가 본문에 없음 등)·중복 줄은 rows에 넣고 problem에 이유 → 미리보기 표에서 고칠 수 있게

import { normalizeSet, setRule, isDateProgram } from './verseSets.js';

export const PROGRAM_NAMES = { worship: '예배', seminar: '세미나', milk: '밀크' };
const PROGRAM_BY_NAME = { 예배: 'worship', 세미나: 'seminar', 밀크: 'milk', worship: 'worship', seminar: 'seminar', milk: 'milk' };

export const LIMITS = { referenceMax: 40, bodyMax: 400, wordMax: 30, titleMax: 60 };

const PROGRAM_RE = /^(예배|세미나|밀크|worship|seminar|milk)/i;

/** "# 예배 261202 제목" 같은 제목 줄 → { program, setLabel, title, error }. title은 없으면 '' */
export function parseHeading(text) {
  const t = String(text).replace(/^#+/, '').trim();
  const pm = PROGRAM_RE.exec(t);
  if (!pm) return { error: '모르는 프로그램 이름이에요 (# 예배 261202 / # 세미나 261202 / # 밀크 1화 제목)' };
  const program = PROGRAM_BY_NAME[pm[1].toLowerCase()];
  const name = PROGRAM_NAMES[program];
  const rest = t.slice(pm[0].length);
  // 회차: 예배·세미나 = 숫자 6자리, 밀크 = 숫자 + (화). 그 뒤는 제목
  const sm = (isDateProgram(program) ? /^\s*(\d+)/ : /^\s*(\d+)\s*화?/).exec(rest);
  if (!sm) return { error: `회차가 없어요 — 프로그램 뒤에 ${setRule(program)}를 적어 주세요 (예: # ${name} ${program === 'milk' ? '1화' : '261202'} 제목)` };
  const setLabel = normalizeSet(program, sm[1]);
  if (!setLabel) return { error: `회차 "${sm[1]}"를 알 수 없어요 — ${setRule(program)}` };
  const title = rest.slice(sm[0].length).replace(/^[\s_\-–—:·|,.)\]]+/, '').trim();
  if (title.length > LIMITS.titleMax) return { error: `회차 제목이 너무 길어요 (${LIMITS.titleMax}자까지, 지금 ${title.length}자)` };
  return { program, setLabel, title };
}

/**
 * 한 구절의 내용 검사 (미리보기 표에서 고칠 때도 씀). 문제가 없으면 null, 있으면 이유 문자열
 * v = { program, setLabel, reference, body, blankWord, blankWrong[] }
 */
export function verseProblem(v) {
  if (!PROGRAM_NAMES[v.program]) return '프로그램이 없어요 (예배·세미나·밀크)';
  if (normalizeSet(v.program, v.setLabel) !== v.setLabel) return `회차가 잘못됐어요 — ${setRule(v.program)}`;
  if (!v.reference) return '장절이 비어 있어요';
  if (v.reference.length > LIMITS.referenceMax) return `장절이 너무 길어요 (${LIMITS.referenceMax}자까지)`;
  if (!v.body) return '본문이 비어 있어요';
  if (v.body.length > LIMITS.bodyMax) return `본문이 너무 길어요 (${LIMITS.bodyMax}자까지)`;
  const hasWord = !!v.blankWord, hasWrong = (v.blankWrong?.length ?? 0) > 0;
  if (hasWord !== hasWrong) return hasWord ? '빈칸 오답 단어 3개가 필요해요' : '빈칸 단어가 비어 있어요';
  if (hasWord) {
    if (!v.body.includes(v.blankWord)) return `빈칸 단어 "${v.blankWord}"가 본문에 없어요`;
    if (v.blankWrong.length !== 3) return `빈칸 오답은 3개여야 해요 (지금 ${v.blankWrong.length}개)`;
    if (new Set(v.blankWrong).size !== 3 || v.blankWrong.includes(v.blankWord)) return '빈칸 오답이 겹치거나 정답과 같아요';
    if ([v.blankWord, ...v.blankWrong].some(w => w.length > LIMITS.wordMax)) return `빈칸 단어가 너무 길어요 (${LIMITS.wordMax}자까지)`;
  }
  return null;
}

/** 쉼표로 나눈 오답 단어 목록 (빈 칸 제거) */
export const splitWords = text => String(text ?? '').split(/[,，、]/).map(s => s.trim()).filter(Boolean);

/**
 * 텍스트 전체 해석
 * 반환 { rows: [{ line, program, setLabel, reference, body, blankWord, blankWrong, problem }], errors: [{ line, text, reason }],
 *        sets: [{ program, setLabel, title }] (제목 줄에 나온 회차, 같은 회차가 또 나오면 제목이 있는 쪽) }
 */
export function parseVerseText(text) {
  const rows = [], errors = [], sets = new Map();
  const seen = new Map();   // "program|회차|장절" → 처음 나온 줄 번호 (같은 파일 안 중복 검사)
  let program = null, setLabel = null;
  const lines = String(text).replace(/^﻿/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = i + 1;
    const s = raw.trim();
    if (!s) return;
    const err = reason => errors.push({ line, text: s, reason });
    if (s.startsWith('#')) {
      const h = parseHeading(s);
      program = h.program ?? null;
      setLabel = h.setLabel ?? null;
      if (h.error) err(h.error);
      else {
        const key = h.program + '|' + h.setLabel;
        if (!sets.has(key) || h.title) sets.set(key, { program: h.program, setLabel: h.setLabel, title: h.title });
      }
      return;
    }
    if (!program) return err('위에 "# 예배 261202" 같은 프로그램·회차 줄이 먼저 있어야 해요');
    const parts = s.split('|').map(p => p.trim());
    if (parts.length !== 2 && parts.length !== 4) {
      return err(parts.length === 1 ? '"장절 | 본문" 형식이 아니에요 (| 가 없어요)'
        : `칸 수가 ${parts.length}개예요 ("장절 | 본문" 또는 "장절 | 본문 | 빈칸단어 | 오답1, 오답2, 오답3")`);
    }
    const v = {
      program,
      setLabel,
      reference: parts[0].replace(/\s+/g, ' '),
      body: parts[1],
      blankWord: parts[2] || null,
      blankWrong: parts.length === 4 ? splitWords(parts[3]) : null,
    };
    if (v.blankWrong && !v.blankWrong.length) v.blankWrong = null;
    const key = program + '|' + setLabel + '|' + v.reference;
    const problem = verseProblem(v) ?? (seen.has(key) ? `같은 장절이 ${seen.get(key)}번째 줄에도 있어요` : null);
    if (!seen.has(key)) seen.set(key, line);
    rows.push({ line, ...v, problem });
  });
  return { rows, errors, sets: [...sets.values()] };
}
