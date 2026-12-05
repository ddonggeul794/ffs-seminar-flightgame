// PC 퀴즈 화면 (명세 5.9): 두루마리 위에 문제, 아래에 1~4번 선지. 결과 표시, 재개 전 1초 "부스트 온!"
// 버튼 4개는 한 번만 만들고 글자·상태만 바꿈 (매번 새로 만들면 누르는 도중 교체돼 클릭이 사라짐)
const TYPE_LABEL = { A: '장절 맞히기', B: '빈칸 채우기', C: '구절 고르기' };

export function createQuizView({ onChoice }) {
  const $ = id => document.getElementById(id);
  const root = $('quiz'), choicesEl = $('quizChoices'), foot = $('quizFoot'), countdown = $('countdown'), flash = $('quizFlash');
  const buttons = [0, 1, 2, 3].map(i => {
    const b = document.createElement('button');
    b.onclick = () => { b.blur(); onChoice(i); };
    choicesEl.appendChild(b);
    return b;
  });

  return {
    showQuestion(q, mode) {
      root.classList.remove('hidden');
      root.dataset.type = q.type;
      $('quizType').textContent = `${TYPE_LABEL[q.type]}`;
      $('quizTitle').textContent = q.title;
      $('quizPrompt').textContent = q.prompt;
      buttons.forEach((b, i) => {
        b.innerHTML = `<span class="num">${i + 1}</span><span class="txt"></span>`;
        b.querySelector('.txt').textContent = q.choices[i] ?? '';
        b.className = '';
        b.disabled = false;
        b.style.display = q.choices[i] == null ? 'none' : '';
      });
      foot.className = '';
      foot.textContent = mode === 'phone'
        ? '📱 폰에서 답을 고르세요 · 타이머는 계속 흐르고 있어요'
        : '숫자 키 1~4 또는 클릭으로 답하세요 · 타이머는 계속 흐르고 있어요';
      countdown.textContent = '';
    },
    /** choice = 고른 번호, effectText = 보상 설명, flashText = 화면 가운데 크게 띄울 효과 문구 */
    showResult(q, choice, correct, effectText, flashText) {
      // "부스터!" 효과: 짧게 커졌다 사라지는 큰 글자 (애니메이션을 처음부터 다시 틀려고 reflow)
      flash.textContent = flashText;
      flash.className = '';
      void flash.offsetWidth;
      flash.className = correct ? 'boost' : 'slow';
      buttons.forEach((b, i) => {
        b.disabled = true;
        b.className = i === q.answer ? 'right' : i === choice ? 'wrong' : 'dim';
      });
      foot.className = correct ? 'ok' : 'bad';
      foot.textContent = (correct ? '⭕ 정답! ' : '❌ 오답 ') + effectText;
    },
    /** 재개 대기: 숫자 대신 큰 글자 (정답 = 부스트 온!, 오답 = 역부스터) */
    showResume(correct) {
      root.classList.add('hidden');
      flash.className = '';
      countdown.textContent = correct ? '🚀 부스트 온!' : '🐢 역부스터';
      countdown.className = '';
      void countdown.offsetWidth;
      countdown.className = correct ? 'boost' : 'slow';
    },
    hide() {
      root.classList.add('hidden');
      flash.className = '';
      countdown.textContent = '';
      countdown.className = '';
    },
  };
}
