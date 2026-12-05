// 퀴즈 문제 생성 (명세 5.9). 정답 판정은 PC 쪽에서만 — 문제의 answer는 폰에 보내지 않는다
//   A. 장절 맞히기: 본문 → 장절 고르기 (오답 = 같은 프로그램 다른 구절의 장절)
//   B. 빈칸 채우기: 본문의 낱말 하나를 비움 (오답 = 구절에 등록된 오답 낱말). 오답 낱말이 없는 구절은 B 안 냄
//   C. 구절 고르기: 장절 → 본문 고르기 (오답 = 같은 프로그램 다른 구절의 본문)
import gameplay from '../../config/gameplay.json';

const Q = gameplay.quiz;
export const BLANK = '＿＿＿';

/** 이 구절 목록으로 퀴즈를 낼 수 있나 (A·C 오답 3개가 필요하므로 4개 이상) */
export const canQuiz = verses => verses.length >= Q.minVerses;

const hasBlank = v => !!(v.blankWord && v.blankWrong?.length >= 3 && v.body.includes(v.blankWord));

function shuffle(arr, rand) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * 한 판 동안 쓰는 문제 뭉치. 같은 구절은 다 쓰기 전까지 다시 안 나옴 (다 쓰면 다시 섞어서 재사용)
 * next() → { type, title, prompt, choices[4], answer(0~3), reference }
 */
export function createQuizDeck(verses, rand = Math.random) {
  let queue = [];
  let lastType = null;

  function next() {
    if (!queue.length) queue = shuffle(verses, rand);
    const v = queue.pop();
    const others = shuffle(verses.filter(o => o !== v), rand);

    // 유형 고르기: 가능한 유형 중 무작위, 직전과 같은 유형은 되도록 피함
    let types = ['A', 'C'];
    if (hasBlank(v)) types.push('B');
    if (types.length > 1 && lastType) types = types.filter(t => t !== lastType);
    const type = types[Math.floor(rand() * types.length)];
    lastType = type;

    let title, prompt, right, wrong;
    if (type === 'A') {
      title = '이 말씀은 어디에 있을까요?';
      prompt = v.body;
      right = v.reference;
      wrong = uniqueOthers(others.map(o => o.reference), right);
    } else if (type === 'B') {
      title = '빈칸에 알맞은 말은?';
      prompt = v.body.replace(v.blankWord, BLANK) + `\n— ${v.reference}`;
      right = v.blankWord;
      wrong = uniqueOthers(shuffle(v.blankWrong, rand), right);
    } else {
      title = '이 장절의 말씀은?';
      prompt = v.reference;
      right = v.body;
      wrong = uniqueOthers(others.map(o => o.body), right);
    }
    const choices = shuffle([right, ...wrong.slice(0, 3)], rand);
    return { type, title, prompt, choices, answer: choices.indexOf(right), reference: v.reference };
  }
  return { next };
}

// 정답과 같은 글자이거나 서로 겹치는 오답은 뺌
function uniqueOthers(list, right) {
  return [...new Set(list)].filter(x => x !== right);
}
