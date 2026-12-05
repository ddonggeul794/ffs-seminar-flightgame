// 도움말 (HELP_TEXT.md): 원 안에 ? 버튼 → 모달. PC 화면과 폰 컨트롤러가 같이 씀
//   openHelp('all')    처음 화면: 공통 + 혼자 하기 + 같이 하기 (탭)
//   openHelp('single') 혼자 하기 메뉴: 혼자 하기 조작법
//   openHelp('multi')  같이 하기 로비(PC·폰): 같이 하기 조작법 (키보드 조작 없음 — 멀티는 핸드폰 전용)
// 키보드 표는 gameplay.json의 키 배치에서 만듦 (키 설정이 바뀌면 도움말도 같이 바뀜)
import gameplay from '../../config/gameplay.json';
import './help.css';

const K = gameplay.keyboard, MU = gameplay.multi;
const KEY_LABEL = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift' };
const keyName = code => KEY_LABEL[code] ?? code.replace(/^Key|^Digit/, '');
const keys = list => [...new Set(list.map(keyName))].map(k => `<kbd>${k}</kbd>`).join(' ');
const answerKeys = () => {
  const n = K.quizAnswers.map(keyName);
  return n.length > 2 && n.every((k, i) => /^\d$/.test(k) && +k === +n[0] + i) ? `<kbd>${n[0]}</kbd> ~ <kbd>${n.at(-1)}</kbd>` : keys(K.quizAnswers);
};

const COMMON = `
<h3>✈️ 진영님! 10분 남았어요!</h3>
<p>진영님이 세미나·예배·밀크 강의에 늦지 않게 비행기로 모셔다 드리세요! ⏰<br>
서울에서 이륙해서 목적지 활주로에 <b>완전히 멈출 때까지</b> 걸린 시간이 내 기록이에요.</p>
<h3>🛫 비행 순서</h3>
<ol>
  <li><b>이륙</b>: 스로틀을 올려 활주로를 달리다가, 속도가 붙으면 기수를 살짝 들어요.</li>
  <li><b>비행</b>: 레이더의 화살표를 따라 목적지로 가요. 높이 날면 안전하고, 낮게 날면 고리가 많은 대신 건물이 위험해요. 🏢</li>
  <li><b>착륙</b>: 목적지 근처에 나타나는 <b>유도 게이트(연한 사각형 줄)</b>를 따라 내려가요. 바퀴가 닿은 뒤 스로틀을 0으로 내리면 자동으로 브레이크가 걸려요.</li>
  <li><b>도착</b>: 활주로 위에서 완전히 멈추면 기록이 찍혀요! 🏁</li>
</ol>
<h3>🛬 착륙 성공 조건</h3>
<p>하나라도 어기면 추락이에요.</p>
<ul>
  <li>목적지 활주로 안에 내리기</li>
  <li>천천히 내려오기 (쿵 하고 떨어지지 않게)</li>
  <li>날개를 수평으로, 기수는 살짝만 들기</li>
  <li>활주로 방향과 나란히</li>
  <li>너무 빠르지 않게</li>
  <li>멈출 때까지 활주로 밖으로 나가지 않기</li>
</ul>
<h3>⭕ 고리와 퀴즈</h3>
<ul>
  <li>하늘의 고리를 지나면 성경 구절 퀴즈가 나와요. 📖 고리는 꼭 지나지 않아도 돼요.</li>
  <li>맞히면 <b>부스터</b>(빨라짐) 🚀, 틀리면 <b>감속</b> 🐢이에요.</li>
  <li>퀴즈를 푸는 동안에도 <b>시간은 계속 흘러요.</b> 답을 고르면 카운트다운 뒤에 다시 날아요.</li>
</ul>
<h3>💥 이러면 게임 오버</h3>
<ul>
  <li>건물, 땅, 바다에 한 번이라도 닿을 때</li>
  <li>착륙 조건을 지키지 못했을 때</li>
</ul>
<h3>🧭 화면 보는 법</h3>
<ul>
  <li><b>레이더</b>(구석의 동그라미): 위쪽이 내가 가는 방향이에요. 화살표가 목적지, 점이 근처 고리예요.</li>
  <li><b>계기</b>: 고도, 속도, 스로틀, 남은 거리, 흐르는 시간</li>
  <li><b>STALL</b> ⚠️: 너무 느려서 떨어지기 직전이라는 뜻이에요. 스로틀을 올리세요.</li>
</ul>`;

const SINGLE = () => `
<h3>핸드폰으로 할 때</h3>
<ul>
  <li>화면의 QR을 핸드폰 카메라로 찍고, 핸드폰을 <b>가로</b>로 들어요.</li>
  <li><b>영점 맞추기</b>: 편하게 든 자세에서 눌러요. 그 자세가 "수평"이 돼요.</li>
  <li><b>좌우로 기울이기</b>: 그쪽으로 선회</li>
  <li><b>앞뒤로 기울이기</b>: 기수 내리기 / 들기</li>
  <li><b>스로틀 슬라이더</b>: 속도 조절</li>
  <li><b>퀴즈</b>: 핸드폰 화면에서 답을 눌러요.</li>
</ul>
<h3>키보드로 할 때</h3>
<table>
  <tr><th>키</th><th>동작</th></tr>
  <tr><td>${keys(K.pitchDown)} / ${keys(K.pitchUp)}</td><td>기수 내리기 / 들기</td></tr>
  <tr><td>${keys(K.rollLeft)} / ${keys(K.rollRight)}</td><td>왼쪽 / 오른쪽으로 기울여 선회</td></tr>
  <tr><td>${keys(K.throttleUp)} / ${keys(K.throttleDown)}</td><td>스로틀 올리기 / 내리기</td></tr>
  <tr><td>${answerKeys()}</td><td>퀴즈 답 고르기</td></tr>
</table>
<h3>기록</h3>
<p>로그인하면 순위에 올라가요. 게스트 기록은 내 기록에서만 보여요.</p>`;

const MULTI = () => `
<h3>참가하기</h3>
<ol>
  <li>PC 화면의 QR을 <b>핸드폰 기본 카메라</b>로 찍어요. (카카오톡 QR로 찍으면 다른 사람으로 인식될 수 있어요)</li>
  <li>처음이면 닉네임을 적고, 비행기 디자인을 골라요.</li>
  <li>영점을 맞추고 <b>준비</b>를 눌러요.</li>
  <li>${MU.minPlayers}명 이상 모두 준비되면 PC에서 코스를 고르고 출발해요.</li>
</ol>
<h3>조작</h3>
<p>혼자 하기의 핸드폰 조작과 같아요. 내 비행기는 내 번호 칸, 내 색깔이에요. 목적지에서도 <b>내 색 활주로</b>로 안내해 주지만, 어느 활주로에 내려도 도착으로 인정돼요. 다른 비행기와는 부딪히지 않아요.</p>
<h3>퀴즈와 아이템</h3>
<ul>
  <li>퀴즈는 사람마다 다른 문제가 나와요.</li>
  <li>맞히면 부스터와 함께 <b>아이템을 하나</b> 받아요. 틀리면 ${MU.wrongSlowS}초 동안 느려져요.</li>
  <li>아이템은 핸드폰에 <b>최대 ${MU.maxItems}개</b>까지 모여요. 꽉 차면 가장 오래된 것부터 빠져요.</li>
  <li>원하는 순간에 아이템 버튼을 눌러 써요.</li>
</ul>
<table>
  <tr><th>아이템</th><th>효과</th></tr>
  <tr><td>🧊 얼음</td><td>1등에 가장 가까운 상대를 ${MU.iceS}초 동안 얼려요</td></tr>
  <tr><td>😇 부스터</td><td>내 속도가 ${MU.itemBoostS}초 동안 빨라져요</td></tr>
  <tr><td>😈 저길보세요</td><td>1등에 가장 가까운 상대의 비행기를 반대 방향으로 돌려놔요</td></tr>
</table>
<h3>끝나면</h3>
<ul>
  <li>도착하거나 게임 오버되면 핸드폰의 <b>"관전 모드로 전환"</b>을 눌러 다른 사람을 구경할 수 있어요. 관전 중에 화면을 탭하면 다음 사람을 봐요.</li>
  <li>순위는 도착 순서가 아니라 <b>기록(시간) 순</b>이에요.</li>
  <li>기록은 로그인 없이 내 핸드폰에 자동으로 저장돼요.</li>
</ul>`;

const PAGES = {
  common: { tab: '게임 설명', title: '❓ 게임 설명', html: () => COMMON },
  single: { tab: '혼자 하기', title: '❓ 혼자 하기 조작법', html: SINGLE },
  multi:  { tab: '같이 하기', title: '❓ 같이 하기 조작법 (핸드폰 전용)', html: MULTI },
};
const WHICH = { all: ['common', 'single', 'multi'], single: ['single'], multi: ['multi'] };

let modal = null;
function build() {
  modal = document.createElement('div');
  modal.className = 'helpModal';
  modal.innerHTML = `<div class="helpCard" role="dialog" aria-modal="true">
    <div class="helpTop"><b class="helpTitle"></b><button type="button" class="helpClose">닫기</button></div>
    <div class="helpTabs"></div>
    <div class="helpBody"></div></div>`;
  modal.addEventListener('click', e => { if (e.target === modal || e.target.closest('.helpClose')) closeHelp(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && isHelpOpen()) { e.stopImmediatePropagation(); closeHelp(); } }, true);
  document.body.appendChild(modal);
}

export function openHelp(which = 'all') {
  if (!modal) build();
  const ids = WHICH[which] ?? WHICH.all;
  const tabs = modal.querySelector('.helpTabs'), body = modal.querySelector('.helpBody');
  const show = id => {
    modal.querySelector('.helpTitle').textContent = ids.length > 1 ? '❓ 도움말' : PAGES[id].title;
    body.innerHTML = PAGES[id].html();
    body.scrollTop = 0;
    for (const b of tabs.children) b.classList.toggle('active', b.dataset.id === id);
  };
  tabs.innerHTML = ids.length > 1 ? ids.map(id => `<button type="button" data-id="${id}">${PAGES[id].tab}</button>`).join('') : '';
  tabs.onclick = e => { const b = e.target.closest('button'); if (b) show(b.dataset.id); };
  show(ids[0]);
  modal.classList.add('show');
}
export function closeHelp() { modal?.classList.remove('show'); }
export const isHelpOpen = () => !!modal?.classList.contains('show');

/** 원 안에 ? 버튼을 붙임 (화면마다 같은 모양) */
export function addHelpButton(parent, which, { before = null, className = '' } = {}) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'helpBtn ' + className;
  b.textContent = '?';
  b.title = b.ariaLabel = '도움말';
  b.addEventListener('click', e => { e.stopPropagation(); openHelp(which); });
  parent.insertBefore(b, before);
  return b;
}
