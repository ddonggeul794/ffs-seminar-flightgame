// 폰 컨트롤러: 기울기·스로틀을 PeerJS로 PC에 보냄, 고리를 지나면 퀴즈 화면 (명세 5.4, 5.9, 6장)
import Peer from 'peerjs';
import { createTilt, applyDeadzone, screenAngle } from './tilt.js';
import { PROTOCOL_VERSION, CONNECT_OPTIONS, normalizeRoomCode, roomPeerId } from '../net/protocol.js';
import { createPhoneLobby } from './lobby.js';
import { ITEMS } from '../game/items.js';
import { addHelpButton } from '../ui/help.js';
import { queueResult, flushPending, saveStatus, myMultiRuns, forgetBests } from './records.js';
import airports from '../../config/airports.json';
import gameplay from '../../config/gameplay.json';

const P = gameplay.phone;
const MU = gameplay.multi;
const $ = id => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const params = new URLSearchParams(location.search);
// 같이 하기 방 QR로 열렸나 (controller.html?room=코드&multi=1). 멀티면 hello 대신 join, 로비 화면 (lobby.js)
const MULTI = params.get('multi') === '1';
if (MULTI) document.body.classList.add('multi');   // 같이 하기: "다시 시작" 버튼 없음 (레이스는 PC가 진행)
let lobby = null;

const state = {
  started: false, startedAt: 0,
  code: normalizeRoomCode(params.get('room')),
  wantConn: false,             // PC 방에 붙어 있어야 하나 (같이 하기에서 나가면 false → 재접속 안 함)
  throttle: 0,                 // 0~1
  roll: 0, pitch: 0,           // 저역통과 필터를 거친 기울기 [°]
  seq: 0,
  rtt: null, lastPong: 0,
  phase: '',
  connError: '',
  resetId: 0,                  // PC가 보낸 스로틀 0 요청 번호 (input에 rid로 돌려줌)
  quiz: null,                  // 지금 문제 { quizId, type, title, prompt, choices }
  nextQuiz: null,              // PC가 미리 보내 둔 다음 문제 (고리를 지나면 state의 quizId로 바로 꺼내 씀)
  confirmRestart: false,       // 다시 시작 확인 창이 떠 있나
  picked: null,                // 내가 고른 번호 (PC 결과가 올 때까지 다시 보냄)
  quizResult: null,            // { quizId, correct, effect, answer }
  // 같이 하기 레이스 (멀티 명세 6·7장)
  info: {},                    // 마지막 state 메시지 (도착 기록·게임 오버 이유·관전 대상 등)
  items: [], itemCan: false, itemTarget: false,   // PC가 관리하는 내 아이템 (보여주기만)
  useSeq: 0, pendingUse: null, // 사용 요청 { id, slot, item, until } — PC 확인(ack)이 올 때까지 다시 보냄
  specSeq: 0,                  // 관전 탭 번호 (PC가 같은 번호를 한 번만 처리)
  lastHitId: 0, hit: null,     // 맞은 알림 { text, until }
  result: null,                // 레이스 결과 { outcome, timeMs, place, quizCorrect, quizTotal, players }
};

const tilt = createTilt();

// =====================================================================
// PeerJS 연결: 폰은 아무 ID로 Peer를 만들고 PC의 방 ID로 접속
// =====================================================================
let peer = null, conn = null, retryTimer = null;

function connect() {
  clearTimeout(retryTimer);
  state.wantConn = true;
  if (!peer || peer.destroyed) {
    peer = new Peer();
    peer.on('open', openConnection);
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), P.reconnectMs); });
    peer.on('error', err => {
      state.connError = err.type === 'peer-unavailable'
        ? 'PC 방을 찾을 수 없어요 — 코드를 확인하거나 PC 화면의 QR을 다시 찍으세요'
        : `연결 오류 (${err.type}) — 다시 시도 중`;
      scheduleRetry();
    });
  } else if (peer.open) {
    openConnection();
  }
}

function openConnection() {
  if (conn && conn.open) return;
  const c = peer.connect(roomPeerId(state.code), CONNECT_OPTIONS);
  conn = c;
  c.on('open', () => {
    state.connError = '';
    state.lastPong = performance.now();
    if (lobby) lobby.onOpen(); else send({ t: 'hello', v: PROTOCOL_VERSION });
    sendPing();
  });
  c.on('data', onMessage);
  c.on('close', () => { if (conn === c) { conn = null; state.rtt = null; scheduleRetry(); } });
  c.on('error', () => {});
}

function scheduleRetry() {
  clearTimeout(retryTimer);
  if (!state.wantConn) return;
  retryTimer = setTimeout(connect, P.reconnectMs);
}

// 연결 끊고 다시 붙지 않음 (같이 하기에서 나가기·방 꽉 참 등)
function disconnect() {
  state.wantConn = false;
  clearTimeout(retryTimer);
  const c = conn;
  conn = null;
  state.rtt = null;
  state.phase = '';
  c?.close();
}

function send(msg) {
  if (conn && conn.open) { try { conn.send(msg); } catch {} }
}

function onMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (lobby?.handle(msg)) return;
  switch (msg.t) {
    case 'hello':
      // 싱글 화면에서 같이 하기 방 코드를 친 경우 → 멀티 화면으로 다시 열기
      if (msg.multi && !lobby) location.replace(`${location.pathname}?room=${encodeURIComponent(state.code)}&multi=1`);
      break;
    case 'pong':
      if (typeof msg.ts === 'number') {
        state.rtt = Math.round(performance.now() - msg.ts);   // 왕복 지연 = 지금 - 보낸 시각
        state.lastPong = performance.now();
      }
      break;
    case 'vibrate':
      if (Array.isArray(msg.pattern)) navigator.vibrate?.(msg.pattern);
      break;
    case 'state':
      if (msg.phase !== state.phase) state.confirmRestart = false;   // 단계가 바뀌면 확인 창은 닫음
      if (msg.phase === 'countdown' && typeof msg.n === 'number' && state.phase !== 'countdown') { state.result = null; state.items = []; }   // 새 레이스
      state.phase = msg.phase;
      state.info = msg;
      state.countN = typeof msg.n === 'number' ? msg.n : null;   // 같이 하기 출발 카운트다운 숫자 (0 = 출발!)
      // 미리 받아 둔 문제면 바로 띄움 (문제 본문 메시지를 기다리지 않음)
      if (msg.phase === 'quiz' && msg.quizId && state.quiz?.quizId !== msg.quizId && state.nextQuiz?.quizId === msg.quizId) {
        showQuiz(state.nextQuiz);
      }
      break;
    case 'quizNext':
      if (Array.isArray(msg.choices)) state.nextQuiz = msg;
      break;
    case 'quiz':   // 같은 문제가 여러 번 올 수 있음 (PC가 다시 보냄) → 새 quizId일 때만 화면을 새로 그림
      if (state.quiz?.quizId !== msg.quizId && Array.isArray(msg.choices)) showQuiz(msg);
      break;
    case 'quizResult':
      if (state.quiz?.quizId === msg.quizId && !state.quizResult) {
        state.quizResult = msg;
        renderQuizResult();
      }
      break;
    case 'items':   // 같이 하기: 내 아이템 목록 (PC가 관리)
      if (!Array.isArray(msg.items)) break;
      state.items = msg.items.filter(id => ITEMS[id]);
      state.itemCan = !!msg.can;
      state.itemTarget = !!msg.target;
      if (state.pendingUse && msg.ack >= state.pendingUse.id) state.pendingUse = null;
      break;
    case 'hit':     // 같이 하기: 내가 아이템에 맞음
      if (typeof msg.id === 'number' && msg.id <= state.lastHitId) break;
      state.lastHitId = msg.id ?? state.lastHitId;
      if (ITEMS[msg.item]) {
        state.hit = { text: `P${msg.from}의 ${ITEMS[msg.item].icon} ${ITEMS[msg.item].name}!`, until: performance.now() + MU.hitBannerMs };
        navigator.vibrate?.([200, 80, 200]);
      }
      break;
    case 'result':  // 같이 하기: 레이스 결과 → 내 토큰으로 기록 저장 (records.js). 받았다고 PC에 알려 그만 보내게
      state.result = msg;
      if (state.handledResult !== (msg.sessionId ?? 'none') + msg.slot) {
        state.handledResult = (msg.sessionId ?? 'none') + msg.slot;
        if (queueResult(msg)) { forgetBests(); flushPending(); }
      }
      send({ t: 'saved', ok: true, sessionId: msg.sessionId ?? null });
      break;
    case 'throttleReset':   // 새 판·다시 시작: 슬라이더를 0으로
      state.throttle = 0;
      state.resetId = msg.id;
      break;
  }
}

// performance.now()는 기기마다 기준이 달라서 PC가 그대로 되돌려 준 값을 폰 시계로만 비교
function sendPing() { send({ t: 'ping', ts: performance.now() }); }
setInterval(() => {
  if (!state.started) return;
  sendPing();
  // 응답이 없으면(네트워크 끊김 등) 직접 끊고 재접속
  if (conn && conn.open && performance.now() - state.lastPong > P.pongTimeoutMs) conn.close();
}, P.pingIntervalMs);

// 조종값 전송: 일정 주기로 "지금 값"만 보냄
let lastSend = performance.now();
setInterval(() => {
  const now = performance.now();
  const dt = (now - lastSend) / 1000;
  lastSend = now;
  // 저역통과 필터(지수 평활): k = 1 - e^(-dt/τ) → 전송 주기가 흔들려도 같은 시정수 τ로 동작
  const k = 1 - Math.exp(-dt / P.smoothingS);
  state.roll  += ((tilt.state.have ? tilt.roll()  : 0) - state.roll)  * k;
  state.pitch += ((tilt.state.have ? tilt.pitch() : 0) - state.pitch) * k;

  if (!state.started || !conn || !conn.open) return;
  send({
    t: 'input',
    seq: ++state.seq,
    roll:  +(P.rollSign  * applyDeadzone(state.roll,  P.deadzoneDeg, P.maxRollDeg)).toFixed(3),
    pitch: +(P.pitchSign * applyDeadzone(state.pitch, P.deadzoneDeg, P.maxPitchDeg)).toFixed(3),
    throttle: +state.throttle.toFixed(3),
    rtt: state.rtt,
    sensor: tilt.state.have,
    rid: state.resetId,
  });
}, 1000 / P.sendHz);

// =====================================================================
// 터치 조작 (Pointer Events: 손가락마다 따로 추적)
// =====================================================================
const throttleEl = $('throttle');
function setThrottleFromY(clientY) {
  const r = throttleEl.getBoundingClientRect();
  state.throttle = clamp((r.bottom - clientY) / r.height, 0, 1);
}
throttleEl.addEventListener('pointerdown', e => { throttleEl.setPointerCapture(e.pointerId); setThrottleFromY(e.clientY); });
throttleEl.addEventListener('pointermove', e => { if (throttleEl.hasPointerCapture(e.pointerId)) setThrottleFromY(e.clientY); });

function tapButton(el, onPress) {
  el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); el.classList.add('pressed'); onPress(); });
  const up = () => el.classList.remove('pressed');
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
}
tapButton($('zeroBtn'), () => { tilt.zero(); state.roll = state.pitch = 0; send({ t: 'zero' }); navigator.vibrate?.(40); });
// 같이 하기 나가기: 실수로 누르지 않게 3초 안에 한 번 더 눌러야. PC에서는 그 사람만 "나감"(게임 오버)으로 처리되고 레이스는 계속
let leaveArmedUntil = 0;
tapButton($('leaveBtn'), () => {
  if (!lobby) return;
  if (performance.now() < leaveArmedUntil) { leaveArmedUntil = 0; lobby.leaveRoom(); navigator.vibrate?.(80); }
  else { leaveArmedUntil = performance.now() + 3000; navigator.vibrate?.(30); }
});
setInterval(() => {
  const armed = performance.now() < leaveArmedUntil;
  $('leaveBtn').classList.toggle('confirm', armed);
  const t = armed ? '한 번 더<br>누르면 나가기' : '나가기';
  if ($('leaveBtn').innerHTML !== t) $('leaveBtn').innerHTML = t;
}, 150);
// 다시 시작: 비행 중(기록이 흐르는 중)엔 확인 창을 띄우고 한 번 더 눌러야 보냄. 확인 창 바깥 아무 곳 = 취소
const IN_FLIGHT = ['flying', 'quiz', 'countdown'];
tapButton($('restartBtn'), () => {
  const connected = !!(conn && conn.open);
  if (state.confirmRestart || !connected || !IN_FLIGHT.includes(state.phase)) {
    state.confirmRestart = false;
    send({ t: 'restart' });
    navigator.vibrate?.(80);
  } else {
    state.confirmRestart = true;
    navigator.vibrate?.(30);
  }
});
$('restartConfirm').addEventListener('pointerdown', e => { e.preventDefault(); state.confirmRestart = false; });

addEventListener('contextmenu', e => e.preventDefault());   // 롱프레스 메뉴 방지

// =====================================================================
// 퀴즈 (정답 판정은 PC가 함. 폰은 고른 번호만 보냄)
// =====================================================================
const quizButtons = [...document.querySelectorAll('#qChoices button')];
for (const b of quizButtons) {
  // 긴 선지는 버튼 안에서 스크롤할 수 있어서 pointerdown이 아니라 click(손을 뗀 순간)으로 받음
  b.addEventListener('click', () => {
    if (!state.quiz || state.picked != null || state.quizResult) return;
    state.picked = +b.dataset.i;
    b.classList.add('picked');
    $('qResult').className = '';
    $('qResult').textContent = '확인 중...';
    sendAnswer();
    navigator.vibrate?.(30);
  });
}
function sendAnswer() {
  if (state.quiz && state.picked != null) send({ t: 'answer', quizId: state.quiz.quizId, choice: state.picked });
}
// 답이 빠졌을 수 있으니 결과가 올 때까지 다시 보냄
setInterval(() => { if (state.picked != null && !state.quizResult && state.phase === 'quiz') sendAnswer(); }, 400);

function showQuiz(q) {
  state.quiz = q;
  state.picked = null;
  state.quizResult = null;
  state.confirmRestart = false;
  renderQuiz();
}

function renderQuiz() {
  const q = state.quiz;
  $('quizScreen').dataset.type = q.type;
  $('qTitle').textContent = q.title ?? '';
  $('qPrompt').textContent = q.prompt ?? '';
  $('qPaper').scrollTop = 0;
  quizButtons.forEach((b, i) => {
    b.innerHTML = `<span class="num">${i + 1}</span><span class="txt"></span>`;
    b.querySelector('.txt').textContent = q.choices[i] ?? '';
    b.style.visibility = q.choices[i] == null ? 'hidden' : '';
    b.className = '';
    b.scrollTop = 0;
  });
  $('qResult').className = '';
  $('qResult').textContent = '답을 누르세요 · 타이머는 계속 흐르고 있어요';
}
function renderQuizResult() {
  const r = state.quizResult;
  quizButtons.forEach((b, i) => {
    b.classList.toggle('right', i === r.answer);
    b.classList.toggle('wrong', i === state.picked && !r.correct);
  });
  $('qResult').className = r.correct ? 'ok' : 'bad';
  if (r.multi) {
    $('qResult').textContent = r.correct
      ? `⭕ 정답! 🚀 부스터 +${r.boostPct}% (${r.boostS}초)${ITEMS[r.item] ? ` · 🎁 ${ITEMS[r.item].icon} ${ITEMS[r.item].name} 획득` : ''}`
      : `❌ 오답 🐢 ${r.slowS}초 감속`;
    return;
  }
  $('qResult').textContent = r.correct
    ? `⭕ 정답! 🚀 부스터${(r.stacks ?? 1) > 1 ? ` ${r.stacks}개 겹침` : ''} (최고 속도 ×${r.mul ?? ''})${r.bonusS ? ` · 기록 −${r.bonusS}초` : ''}`
    : '❌ 오답 🐢 역부스터 (부스터 사라짐 · 속도 감소 + 조종 둔화)';
}

// =====================================================================
// 시작: 전체화면 → 가로 고정 → 센서 → 화면 꺼짐 방지 → 연결
// =====================================================================
$('secure').textContent = window.isSecureContext
  ? '🔒 보안 연결 OK'
  : '⚠ 보안 연결이 아닙니다 — 기울기 센서가 막힐 수 있어요 (https 주소로 접속하세요)';
if (state.code) {
  $('codeInput').value = state.code;
}

$('startBtn').onclick = async () => {
  const code = normalizeRoomCode($('codeInput').value);
  if (!code) { $('codeInput').focus(); return; }
  state.code = code;
  await prepareDevice();
  connect();
};

// 버튼을 누른 순간 불러야 하는 것들: 센서 권한(iOS) → 전체화면 → 가로 고정 → 센서 시작 → 화면 꺼짐 방지 (같이 하기는 참가 버튼에서)
// 어느 단계가 실패해도 센서 시작·연결은 계속함 (아이폰은 전체화면·가로 고정이 없음)
async function prepareDevice() {
  // iOS 사파리는 센서 권한을 따로 물어야 하고, 버튼을 누른 그 순간(다른 await 전)에 물어야 허락 창이 뜸. 안드로이드 크롬에는 이 함수가 없음
  if (typeof DeviceOrientationEvent?.requestPermission === 'function') {
    try { await DeviceOrientationEvent.requestPermission(); } catch {}
  }
  try { await enterFullscreenLandscape(); } catch {}
  if (!state.started) {
    tilt.start();
    state.started = true;
    state.startedAt = performance.now();
  }
  if (!wakeLock) requestWakeLock();
  document.body.classList.add('started');
  $('startScreen').style.display = 'none';
}

// 전체화면·가로 고정은 오래 기다리지 않음: 폰을 세로로 쥔 채(닉네임 입력 직후 등) 누르면
// 일부 안드로이드 폰에서 orientation.lock()이 끝나지 않고 멈춰 있어 다음 단계로 못 넘어감 (2026-12-05 멀티 참가 버그)
const settleWithin = (promise, ms) => Promise.race([promise.then(() => 'ok', () => 'fail'), new Promise(r => setTimeout(() => r('timeout'), ms))]);
async function enterFullscreenLandscape() {
  document.activeElement?.blur?.();   // 키보드가 떠 있으면 닫기
  // 아이폰 사파리는 requestFullscreen이 없음 (아이패드는 있음) → 건너뜀
  const fs = document.documentElement.requestFullscreen;
  if (fs && !document.fullscreenElement) await settleWithin(Promise.resolve().then(() => fs.call(document.documentElement, { navigationUI: 'hide' })), 1500);
  const r = screen.orientation?.lock ? await settleWithin(Promise.resolve().then(() => screen.orientation.lock('landscape')), 1500) : 'fail';   // 전체화면일 때만 허용됨. 아이폰은 없음
  if (r === 'fail') warnText = '가로 고정 실패 — 폰의 자동 회전을 켜고 가로로 쥐세요';
}

document.addEventListener('fullscreenchange', () => {
  // 뒤로가기 제스처 등으로 전체화면이 풀리면 가로 고정도 풀림 → 다시 켜는 버튼
  $('fullscreenBtn').style.display = state.started && !document.fullscreenElement ? 'block' : 'none';
});
$('fullscreenBtn').onclick = enterFullscreenLandscape;

// 화면 꺼짐 방지 (Wake Lock). 다른 앱에 갔다 오면 풀리므로 돌아올 때 다시 요청
let wakeLock = null;
async function requestWakeLock() {
  if (!('wakeLock' in navigator)) { $('wakeText').textContent = '화면꺼짐방지 ✖'; return; }
  try {
    wakeLock = await navigator.wakeLock.request('screen');
    $('wakeText').textContent = '화면꺼짐방지 ✔';
    wakeLock.addEventListener('release', () => { wakeLock = null; $('wakeText').textContent = '화면꺼짐방지 ✖'; });
  } catch { $('wakeText').textContent = '화면꺼짐방지 ✖'; }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !state.started) return;
  if (!wakeLock) requestWakeLock();
  if (state.wantConn && (!conn || !conn.open)) connect();   // 백그라운드에 있다 돌아오면 바로 재접속
});

// =====================================================================
// 화면 표시
// =====================================================================
let warnText = '';
const PHASE_LABEL = { lobby: 'PC: 대기 중', course: 'PC: 코스 고르는 중', flying: '비행 중', gameover: '💥 추락', quiz: '퀴즈', countdown: '곧 재개', result: MULTI ? '레이스 끝' : '도착!',
  frozen: '🥶 얼음', finished: '🛬 도착', spectating: '👀 관전 중' };

function draw() {
  const connected = !!(conn && conn.open);
  $('connDot').classList.toggle('on', connected);
  $('connText').textContent = connected ? `연결됨 (${state.code})` : (state.connError || '연결 중...');
  $('latency').textContent = `지연 ${state.rtt ?? '--'} ms`;
  $('phaseText').textContent = connected ? (PHASE_LABEL[state.phase] ?? '') : '';
  if (lobby) {
    lobby.draw(connected, state.phase);
    if (!connected) lobby.setConnText(state.connError || 'PC에 연결 중...');
  }

  $('throttleFill').style.height = state.throttle * 100 + '%';
  $('throttleValue').textContent = Math.round(state.throttle * 100) + '%';

  const r = state.roll, p = state.pitch;
  // 지평선: 폰을 오른쪽으로 기울이면 지평선은 반대로 기울어 보임 (조종석에서 보는 모습)
  $('horizon').style.transform = `translateY(${clamp(p, -45, 45) * 2}px) rotate(${-r}deg)`;
  $('numbers').textContent = `롤 ${r.toFixed(0)}° · 피치 ${p.toFixed(0)}°`;

  let w = warnText;
  if (state.started && !tilt.state.have && performance.now() - state.startedAt > 1500) {
    const d = tilt.state.diag;
    w = `기울기 센서 값이 안 들어옵니다 [보안 ${window.isSecureContext ? 'O' : 'X'} · 방향 ${d.orientation} · 동작 ${d.motion} · 각도 ${screenAngle()}°]`;
  }
  $('warn').textContent = w;

  $('restartConfirm').classList.toggle('show', state.confirmRestart);
  $('restartBtn').classList.toggle('confirm', state.confirmRestart);

  // 퀴즈 화면은 PC가 퀴즈 단계일 때만. 재개 대기 중엔 조종기 위에 "부스트 온!" (손이 슬라이더를 만질 수 있게)
  $('quizScreen').classList.toggle('show', connected && state.phase === 'quiz' && !!state.quiz);
  // 재개 대기 1초: 숫자 없이 "부스트 온!" (결과를 못 받았으면 "곧 재개")
  const frozen = connected && state.phase === 'frozen';
  const cd = connected && (state.phase === 'countdown' || frozen);
  $('countdown').classList.toggle('show', cd);
  if (frozen) {
    const html = `<span class="ice">🥶 ${state.info.n ?? ''}</span><small>얼었어요! 녹으면 같은 속도로 다시 출발해요</small>`;
    if ($('countdown').innerHTML !== html) $('countdown').innerHTML = html;
  } else if (cd && state.countN != null) {
    // 같이 하기 출발 카운트다운 (퀴즈 재개 대기와 같은 덮개를 씀)
    const html = `<span class="boost">${state.countN > 0 ? state.countN : '출발!'}</span><small>${state.countN > 0 ? '스로틀은 0에 두고 신호를 기다리세요' : '스로틀을 올리세요!'}</small>`;
    if ($('countdown').innerHTML !== html) $('countdown').innerHTML = html;
  } else if (cd) {
    const ok = state.quizResult?.correct;
    const big = ok === true ? '🚀 부스트 온!' : ok === false ? (MULTI ? '🐢 감속' : '🐢 역부스터') : '곧 재개';
    const html = `<span class="${ok === false ? 'slow' : 'boost'}">${big}</span><small>폰을 수평으로 · 스로틀 확인</small>`;
    if ($('countdown').innerHTML !== html) $('countdown').innerHTML = html;
  }
  if (MULTI) drawRace(connected);

  requestAnimationFrame(draw);
}

// =====================================================================
// 같이 하기 레이스: 아이템 칸, 맞은 알림, 도착·게임 오버·관전·결과 화면
// =====================================================================
const fmtTime = (ms, cs = true) => {
  const t = Math.max(0, ms) / 1000, m = Math.floor(t / 60), s = t - m * 60;
  return cs ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`;
};
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const itemButtons = [...document.querySelectorAll('#items button')];
// 지금 칸 i의 아이템 (사용 요청 중인 칸은 빈 것처럼 — PC 확인이 오면 목록이 새로 옴)
const shownItems = () => state.items.filter((_, i) => !(state.pendingUse && state.pendingUse.slot === i));
function itemUsable(id) {
  return !!id && !state.pendingUse && state.itemCan && state.phase === 'flying' && (!ITEMS[id].targetsOther || state.itemTarget);
}
itemButtons.forEach((b, i) => tapButton(b, () => {
  const id = shownItems()[i];
  if (!itemUsable(id)) { if (id) navigator.vibrate?.(15); return; }
  const slot = state.items.indexOf(id);
  state.pendingUse = { id: ++state.useSeq, slot, item: id, until: performance.now() + 2000 };
  sendUse();
  navigator.vibrate?.(40);
}));
function sendUse() {
  const u = state.pendingUse;
  if (u) send({ t: 'useItem', slot: u.slot, item: u.item, id: u.id });
}
// PC 확인(ack)이 올 때까지 다시 보냄. 2초 넘게 안 오면 포기 (목록은 PC가 다시 보내 줌)
setInterval(() => {
  if (!state.pendingUse) return;
  if (performance.now() > state.pendingUse.until) { state.pendingUse = null; return; }
  sendUse();
}, MU.itemUseResendMs);

// 관전: 처음 누르면 관전 모드, 이후 화면을 탭할 때마다 다음 사람. 빠질 수 있어 몇 번 보냄 (PC는 같은 id를 한 번만)
function spectateNext() {
  const msg = { t: 'spectate', dir: 1, id: ++state.specSeq };
  for (const ms of [0, 150, 300]) setTimeout(() => send(msg), ms);
  navigator.vibrate?.(30);
}
tapButton($('spectateBtn'), spectateNext);
$('raceOver').addEventListener('pointerdown', e => { if (state.phase === 'spectating' && e.target.id !== 'spectateBtn') spectateNext(); });

// 결과 화면의 기록 저장 줄: 저장 중 / 저장됨(+멀티 최고 기록 갱신 여부) / 실패
function saveLine(r) {
  if (r.outcome !== 'landed') return '<span class="save">도착하지 못해서 기록은 저장되지 않아요</span>';
  if (r.offline) return '<span class="save">오프라인 모드 — 기록을 저장하지 않아요</span>';
  if (r.saveError || !r.sessionId) return `<span class="save bad">⚠ PC가 방 결과를 저장하지 못해서 기록을 저장할 수 없어요${r.saveError ? ` (${esc(r.saveError)})` : ''}</span>`;
  const st = saveStatus.get(r.sessionId);
  if (!st || st.state === 'saving') return '<span class="save">기록 저장 중...</span>';
  if (st.state === 'error') return `<span class="save bad">⚠ 기록 저장 실패: ${esc(st.error)}${st.retry ? ' — 이 폰에 보관했다가 다시 시도해요' : ''}</span>`;
  const best = st.isBest ? (st.prevBestMs ? `🎉 멀티 최고 기록 갱신! (이전 ${fmtTime(st.prevBestMs)})` : '🎉 이 코스 첫 멀티 기록!') : `내 멀티 최고 ${fmtTime(st.prevBestMs)}`;
  return `<span class="save">✔ 기록 저장됨 · ${best}</span>`;
}

// 내 멀티 기록 화면
const PROGRAM_NAME = { worship: '예배', seminar: '세미나', milk: '밀크' };
const destName = id => airports.destinations.find(d => d.id === id)?.name ?? id;
async function openMyRuns() {
  $('myRuns').classList.add('show');
  $('myRunsBody').innerHTML = '<div class="empty">불러오는 중...</div>';
  const res = await myMultiRuns();
  if (res.error) { $('myRunsBody').innerHTML = `<div class="empty">${esc(res.error)}</div>`; return; }
  if (!res.rows.length) { $('myRunsBody').innerHTML = '<div class="empty">아직 저장된 멀티 기록이 없어요. 도착하면 저장돼요!</div>'; return; }
  const date = iso => new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
  $('myRunsBody').innerHTML = `<table><tr><th>날짜</th><th>코스</th><th>프로그램</th><th>순위</th><th>기록</th><th>퀴즈</th></tr>${
    res.rows.map(r => `<tr><td>${date(r.created_at)}</td><td>서울 → ${esc(destName(r.route))}</td><td>${PROGRAM_NAME[r.program] ?? ''}</td>
      <td>${r.place ? r.place + '위' : '-'}</td><td class="t">${fmtTime(r.time_ms)}</td><td>${r.quiz_correct}/${r.quiz_total}</td></tr>`).join('')}</table>`;
}
for (const id of ['lbMyBtn', 'roMyBtn']) $(id).addEventListener('click', openMyRuns);
$('myRunsClose').addEventListener('click', () => $('myRuns').classList.remove('show'));

let itemsKey = '', overKey = '';
function drawRace(connected) {
  // 아이템 칸
  const list = shownItems();
  const ik = [list.join(), state.itemCan, state.itemTarget, state.phase, !!state.pendingUse, state.pendingUse?.slot].join('|');
  if (ik !== itemsKey) {
    itemsKey = ik;
    itemButtons.forEach((b, i) => {
      const id = list[i];
      b.className = !id ? 'empty' : itemUsable(id) ? '' : 'locked';
      b.innerHTML = id ? `<span class="ic">${ITEMS[id].icon}</span>${ITEMS[id].name}` : '빈 칸';
    });
  }
  // 맞은 알림
  const hit = state.hit && performance.now() < state.hit.until ? state.hit.text : '';
  if ($('hitToast').textContent !== hit) $('hitToast').textContent = hit;
  $('hitToast').classList.toggle('show', !!hit);

  // 도착·게임 오버·관전·결과 화면
  const ph = connected ? state.phase : '', inf = state.info;
  let cls = '', title = '', body = '', btn = false, hint = '';
  if (ph === 'finished') {
    cls = 'good'; title = '🛬 도착!';
    body = `<big>${fmtTime(inf.timeMs ?? 0)}</big>${inf.place ? `지금 ${inf.place}위` : ''}`;
    btn = true; hint = '누르지 않으면 레이스가 끝날 때까지 이 화면이에요';
  } else if (ph === 'gameover') {
    cls = 'bad';
    title = inf.outcome === 'timeout' ? '⏰ 시간 초과' : inf.outcome === 'left' ? '🚪 나감' : '💥 게임 오버';
    body = inf.outcome === 'timeout' ? '제한 시간이 지났어요' : esc(inf.reason ?? '');
    btn = true;
  } else if (ph === 'spectating') {
    title = '👀 관전 중';
    body = inf.watch ? `<b>P${inf.watch.slot} ${esc(inf.watch.nickname)}</b> 따라가는 중<br>아직 날고 있는 사람 ${inf.flying ?? 0}명` : '날고 있는 사람이 없어요';
    hint = inf.watch && inf.flying > 1 ? '화면을 탭하면 다음 사람' : '';
  } else if (ph === 'result') {
    const r = state.result;
    title = '🏁 레이스 끝';
    if (r) {
      cls = r.outcome === 'landed' ? 'good' : 'bad';
      const out = { landed: '🛬 도착', crash: '💥 게임 오버', timeout: '⏰ 시간 초과', left: '🚪 나감' }[r.outcome] ?? '';
      body = r.outcome === 'landed'
        ? `<big>${r.place}위 · ${fmtTime(r.timeMs)}</big>퀴즈 ${r.quizCorrect}/${r.quizTotal} 맞힘`
        : `${out}<br>퀴즈 ${r.quizCorrect}/${r.quizTotal} 맞힘`;
      body += saveLine(r);
    } else body = '결과를 받는 중...';
    hint = 'PC에서 다음을 고르는 중이에요 (한 판 더 · 로비로 · 나가기)';
  }
  const showMy = ph === 'result';
  const key = [ph, cls, title, body, btn, hint, showMy].join('|');
  if (key !== overKey) {
    overKey = key;
    $('raceOver').className = title ? 'show ' + cls : '';
    $('roTitle').textContent = title;
    $('roBody').innerHTML = body;
    $('spectateBtn').style.display = btn ? '' : 'none';
    $('roMyBtn').style.display = showMy ? '' : 'none';
    $('roHint').textContent = hint;
  }
}

// 같이 하기: 참가 화면부터 (방 코드가 있을 때만. 없으면 싱글처럼 코드를 쳐서 들어오고, PC가 멀티 방이라고 알려 주면 다시 열림)
if (MULTI && state.code) {
  lobby = createPhoneLobby({
    code: state.code, prepareDevice, connect, disconnect, send,
    zero: () => { tilt.zero(); state.roll = state.pitch = 0; send({ t: 'zero' }); },
  });
}
requestAnimationFrame(draw);

// 개발 서버에서만: 브라우저 자동 테스트용 (배포 빌드에는 안 들어감)
if (import.meta.env.DEV) window.__ctl = { state, onMessage };

// 도움말 ? 버튼: 같이 하기 대기 화면 (같이 하기 조작법만, 키보드 없음)
addHelpButton($('lbBtnRow'), 'multi');
