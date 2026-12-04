// PC 게임 진입점: 플레이 방법 선택 → 비행
import qrcode from 'qrcode-generator';
import { createScene } from './game/scene.js';
import { createFlightState, resetFlight, stepFlight } from './game/flight.js';
import { KeyboardInput } from './input/KeyboardInput.js';
import { PhoneInput } from './input/PhoneInput.js';
import gameplay from '../config/gameplay.json';

const $ = id => document.getElementById(id);
const F = gameplay.flight;

// ---------------------------------------------------------------------
// 입력 소스
// ---------------------------------------------------------------------
const keyboard = new KeyboardInput();
const phone = new PhoneInput();
const sources = { keyboard, phone };
const LABEL = { keyboard: '⌨ 키보드', phone: '📱 폰' };
let mode = null;              // 비행에 쓰는 입력 (시작 버튼을 눌러야 정해짐)
let selected = 'phone';       // 창에서 고른 탭

// ---------------------------------------------------------------------
// 게임 상태와 루프
// ---------------------------------------------------------------------
const view = createScene(document.body);
const flight = createFlightState();
let paused = true;            // 플레이 방법 창이 열려 있으면 정지
let lastPhase = null;
view.snapCamera(flight);

let lastTime = performance.now();
requestAnimationFrame(frame);

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);   // 탭 전환 등으로 dt가 튀지 않게 [s]
  lastTime = now;

  for (const src of Object.values(sources)) src.update(dt);
  const input = mode ? sources[mode] : null;

  if (!paused && input) {
    if (input.takeRestart()) restart();
    input.takeQuizAnswer();   // 퀴즈는 5단계. 지금은 버림
    const ev = stepFlight(flight, input, dt);
    if (ev === 'crash') input.notify({ t: 'vibrate', pattern: [300, 100, 300] });
  } else {
    keyboard.takeRestart();
    phone.takeRestart();
  }
  sendPhaseIfChanged();

  view.render(flight, dt, !paused);
  drawHUD(input);
  requestAnimationFrame(frame);
}

function restart() {
  resetFlight(flight);
  view.snapCamera(flight);
}

// 폰에 현재 단계 알림 (lobby | flying | gameover ...)
function sendPhaseIfChanged() {
  const phase = paused ? 'lobby' : flight.phase === 'crashed' ? 'gameover' : 'flying';
  if (phase === lastPhase) return;
  lastPhase = phase;
  phone.send({ t: 'state', phase });
}
// 폰이 새로 붙으면 현재 단계를 다시 보내도록
phone.onChange = () => { lastPhase = null; renderPhonePane(); updateSetupUI(); };

// ---------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------
const hud = $('hud'), message = $('message'), phoneBox = $('phoneBox');

function drawHUD(input) {
  if (!input) { hud.style.display = 'none'; return; }
  hud.style.display = '';
  const phoneLost = mode === 'phone' && !phone.ready;
  let extra = '';
  if (mode === 'phone') {
    extra = phoneLost
      ? '<div class="dim">📱 연결 끊김 — 조종 중립</div>'
      : `<div class="dim">roll ${phone.roll.toFixed(2)} · pitch ${phone.pitch.toFixed(2)} · 지연 ${phone.rtt ?? '--'} ms${phone.sensorOk ? '' : ' · ⚠ 폰 센서 없음'}</div>`;
  }
  hud.innerHTML = `
    <div>조작: <b>${LABEL[mode]}</b></div>
    <div>속도: <b>${(flight.speed * 3.6).toFixed(0)}</b> km/h</div>
    <div>고도: <b>${(flight.pos.y - F.planeGroundYM).toFixed(0)}</b> m</div>
    <div>스로틀: ${(input.throttle * 100).toFixed(0)}%</div>
    <div class="bar"><div style="width:${input.throttle * 100}%"></div></div>
    ${extra}`;

  let msg = '';
  if (!paused) {
    const restartKey = mode === 'phone' ? '폰의 "다시 시작"' : 'R 키';
    if (phoneLost) msg = '📱 연결 끊김 — 폰을 다시 접속하세요';
    else if (flight.phase === 'crashed') msg = `💥 추락! ${restartKey}를 눌러 처음 위치로`;
    else if (flight.phase === 'ready') msg = mode === 'phone' ? '스로틀 슬라이더를 올려 출발' : 'Shift(또는 E)로 스로틀을 올려 출발';
    else if (flight.onGround && flight.speed < F.takeoffSpeedMps && input.throttle < F.takeoffSpeedMps / F.maxSpeedMps)
      msg = '스로틀을 더 올려야 이륙할 수 있어요';
  }
  message.textContent = msg;
  phoneBox.style.display = phoneLost && !paused ? 'block' : 'none';
}

let toastTimer;
function showToast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').textContent = '', 4000);
}

// ---------------------------------------------------------------------
// 플레이 방법 선택 창
// ---------------------------------------------------------------------
const setup = $('setup'), startBtn = $('startBtn');
const tabs = document.querySelectorAll('.tabs [data-mode]');

function qrDataUrl(text) {
  const qr = qrcode(0, 'M');   // 0 = 크기 자동, M = 오류 정정 15%
  qr.addData(text);
  qr.make();
  return qr.createDataURL(4, 2);
}

let lastQrCode = null;
function renderPhonePane() {
  const st = phone.status;
  if (phone.code && phone.code !== lastQrCode && phone.peer?.open) {
    lastQrCode = phone.code;
    const img = qrDataUrl(phone.controllerUrl());
    $('qrImg').src = img;
    phoneBox.querySelector('img').src = img;
  }
  const ready = !!phone.peer?.open;
  $('roomCode').textContent = ready ? phone.code : '-----';
  phoneBox.querySelector('.code').textContent = ready ? phone.code : '';
  $('phoneUrl').textContent = new URL('controller.html', location.href).href.split('?')[0];
  const el = $('phoneStatus');
  const text = {
    starting: '연결 준비 중...',
    waiting:  '폰 접속 기다리는 중...',
    connected: `✔ 폰 연결됨 · 지연 ${phone.rtt ?? '--'} ms`,
    lost:     '연결 끊김 — 폰에서 다시 접속하세요',
    error:    phone.error,
  }[st];
  el.textContent = text;
  el.className = 'status' + (st === 'connected' ? ' ok' : st === 'error' || st === 'lost' ? ' bad' : '');
}

// 키보드 조작표는 gameplay.json의 키 배치에서 만듦
const KEY_LABEL = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift' };
function keyName(code) { return KEY_LABEL[code] ?? code.replace(/^Key|^Digit/, ''); }
function keys(list) { return [...new Set(list.map(keyName))].map(k => `<kbd>${k}</kbd>`).join(' '); }
{
  const K = gameplay.keyboard;
  $('keyTable').innerHTML = [
    [keys(K.rollLeft) + ' / ' + keys(K.rollRight), '좌우로 기울이기(롤) → 기울인 쪽으로 선회'],
    [keys(K.pitchUp) + ' / ' + keys(K.pitchDown), '기수 올리기(상승) / 내리기(하강)'],
    [keys(K.throttleUp) + ' / ' + keys(K.throttleDown), '스로틀 올리기 / 내리기. 올리면 출발'],
    [keys(K.quizAnswers), '퀴즈 답 고르기 (5단계에서)'],
    [keys(K.restart), '다시 시작 (활주로 처음 위치로)'],
    ['<kbd>Esc</kbd>', '이 창 다시 열기 (일시정지)'],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
}

function updateSetupUI() {
  for (const t of tabs) t.classList.toggle('active', t.dataset.mode === selected);
  $('phonePane').style.display = selected === 'phone' ? '' : 'none';
  $('keyboardPane').style.display = selected === 'keyboard' ? '' : 'none';
  const ok = sources[selected].ready;
  startBtn.disabled = !ok;
  startBtn.textContent = ok ? '비행 시작' : '폰을 먼저 연결하고 폰에서 "시작"을 누르세요';
}

// 창이 열려 있는 동안 연결 상태·지연 실시간 갱신
setInterval(() => { if (!setup.classList.contains('hidden')) { renderPhonePane(); updateSetupUI(); } }, 200);

function openSetup() {
  paused = true;
  if (mode) selected = mode;
  keyboard.enabled = false;
  updateSetupUI();
  setup.classList.remove('hidden');
}
function closeSetup() {
  setup.classList.add('hidden');
  document.activeElement?.blur();   // 버튼에 포커스가 남으면 Space/Enter가 버튼을 눌러버림
  keyboard.enabled = mode === 'keyboard';
  paused = false;
}

for (const t of tabs) t.onclick = () => { selected = t.dataset.mode; updateSetupUI(); };
startBtn.onclick = () => {
  if (selected !== mode) {
    mode = selected;
    if (mode === 'keyboard') keyboard.throttle = 0;
    restart();   // 조작 방식을 바꾸면 처음 위치에서
  }
  closeSetup();
};
addEventListener('keydown', e => {
  if (e.code !== 'Escape') return;
  if (setup.classList.contains('hidden')) openSetup();
  else if (!startBtn.disabled) startBtn.click();
});

phone.start();
renderPhonePane();
updateSetupUI();
