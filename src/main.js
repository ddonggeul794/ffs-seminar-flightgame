// PC 게임 진입점: 플레이 방법 선택 → 코스 선택 → 비행 → 결과
import qrcode from 'qrcode-generator';
import { createScene } from './game/scene.js';
import { createFlightState, maxSpeedAt } from './game/flight.js';
import { createRun, startRun, stepRun, elapsedMs, destinationOf } from './game/run.js';
import { destinations, isOpen, headingToCompass } from './game/world.js';
import { getWorldBuildings } from './game/city.js';
import { nearestBuilding } from './game/collision.js';
import { createRadar } from './ui/radar.js';
import { KeyboardInput } from './input/KeyboardInput.js';
import { PhoneInput } from './input/PhoneInput.js';
import gameplay from '../config/gameplay.json';

const $ = id => document.getElementById(id);
const F = gameplay.flight;
const PROGRAMS = { worship: '예배', seminar: '세미나', milk: '밀크' };

// ---------------------------------------------------------------------
// 입력 소스
// ---------------------------------------------------------------------
const keyboard = new KeyboardInput();
const phone = new PhoneInput();
const sources = { keyboard, phone };
const LABEL = { keyboard: '⌨ 키보드', phone: '📱 폰' };

// 메뉴에서 고른 값 (시작을 눌러야 적용)
const choice = { mode: 'phone', program: 'seminar', dest: destinations.find(d => isOpen(d.id))?.id };
let mode = null;              // 지금 비행에 쓰는 입력

// ---------------------------------------------------------------------
// 최고 기록 (6단계에서 Supabase로 옮김. 지금은 이 브라우저에만 저장)
// ---------------------------------------------------------------------
const bestKey = (dest, program) => `ffs.best.${dest}.${program}`;
const getBest = (dest, program) => Number(localStorage.getItem(bestKey(dest, program))) || null;
function saveBest(dest, program, ms) {
  const old = getBest(dest, program);
  if (old && old <= ms) return false;
  localStorage.setItem(bestKey(dest, program), String(Math.round(ms)));
  return true;
}

export function fmtTime(ms, cs = true) {
  const t = Math.max(0, ms) / 1000, m = Math.floor(t / 60), s = t - m * 60;
  return cs ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------
// 게임 상태와 루프
// ---------------------------------------------------------------------
const view = createScene(document.body);
const flight = createFlightState();
const run = createRun();
let paused = true;            // 메뉴가 열려 있으면 물리 정지 (타이머는 계속 흐름)
let lastPhase = null;
view.snapCamera(flight);

let lastTime = performance.now();
requestAnimationFrame(frame);

function frame(now) {
  const dt = Math.min((now - lastTime) / 1000, 0.05);   // 탭 전환 등으로 dt가 튀지 않게 [s]
  lastTime = now;

  for (const src of Object.values(sources)) src.update(dt);
  const input = mode ? sources[mode] : null;

  const restartReq = keyboard.takeRestart() | phone.takeRestart();
  keyboard.takeQuizAnswer(); phone.takeQuizAnswer();   // 퀴즈는 5단계. 지금은 버림

  if (!paused && input && run.destId) {
    if (restartReq) restartRun();
    const ev = stepRun(run, flight, input, dt, now);
    if (ev === 'crash') onCrash();
    else if (ev === 'landed') onLanded();
  }
  sendPhaseIfChanged();

  view.render(flight, dt, !paused);
  drawHUD(input, now);
  requestAnimationFrame(frame);
}

function restartRun() {
  clearTimeout(resultTimer);
  view.clearExplosion();
  resetThrottles();
  startRun(run, flight, run.destId, run.program);
  view.snapCamera(flight);
  $('result').classList.add('hidden');
}

// 새 판은 항상 스로틀 0에서 (폰 슬라이더도 0으로 내림)
function resetThrottles() {
  for (const src of Object.values(sources)) src.resetThrottle();
}

// 충돌: 폭발을 잠깐 보여 준 뒤 게임 오버 화면
let resultTimer;
function onCrash() {
  sources[mode].notify({ t: 'vibrate', pattern: [300, 100, 300] });
  view.explode(run.crashPos);
  clearTimeout(resultTimer);
  resultTimer = setTimeout(() => { if (run.phase === 'gameover' && !paused) showResult(); }, gameplay.collision.explosionDelayMs);
}
function onLanded() {
  sources[mode].notify({ t: 'vibrate', pattern: [80, 60, 80] });
  showResult();
}

// 폰에 현재 단계 알림 (lobby | flying | result | gameover)
function sendPhaseIfChanged() {
  const phase = paused ? 'lobby'
    : run.phase === 'landed' ? 'result'
    : run.phase === 'gameover' ? 'gameover' : 'flying';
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
const radar = createRadar($('radar'));
let radarFrame = 0, lastStallBuzz = 0;

function drawHUD(input, now) {
  const active = !!(input && run.destId);
  hud.style.display = $('topCenter').style.display = $('radar').style.display = active ? '' : 'none';
  if (!active) { message.textContent = ''; phoneBox.style.display = 'none'; return; }

  const dest = destinationOf(run);
  const dx = dest.x - flight.pos.x, dz = dest.z - flight.pos.z;
  const dist = Math.hypot(dx, dz);
  // 목적지 방향을 말로: 진행 방향 기준 상대 각도 (-180~180, + = 오른쪽)
  const bearing = Math.atan2(dx, -dz) * 180 / Math.PI;
  const rel = ((bearing - headingToCompass(flight.heading)) % 360 + 540) % 360 - 180;
  const turn = Math.abs(rel) < 8 ? '▲ 정면'
    : Math.abs(rel) > 150 ? '▼ 뒤쪽 — 돌아가세요'
    : rel < 0 ? `◀ 왼쪽으로 ${Math.round(-rel)}°` : `오른쪽으로 ${Math.round(rel)}° ▶`;
  const eta = flight.speed > 1 ? fmtTime(dist / flight.speed * 1000, false) : '--:--';
  $('destText').textContent = `${dest.name} ${(dist / 1000).toFixed(1)} km · 도착까지 ${eta} ·`;
  $('turnText').textContent = turn;
  if (radarFrame++ % 2 === 0) radar.draw(flight, dest, getWorldBuildings().within(flight.pos.x, flight.pos.z, gameplay.radar.rangeM));
  $('timer').textContent = fmtTime(elapsedMs(run, now));

  const phoneLost = mode === 'phone' && !phone.ready;
  let extra = '';
  if (mode === 'phone') {
    extra = phoneLost
      ? '<div class="dim">📱 연결 끊김 — 조종 중립</div>'
      : `<div class="dim">지연 ${phone.rtt ?? '--'} ms${phone.sensorOk ? '' : ' · ⚠ 폰 센서 없음'}</div>`;
  }
  const best = getBest(run.destId, run.program);
  const vs = flight.vy;
  hud.innerHTML = `
    <div>${PROGRAMS[run.program]} · 서울 → <b>${dest.name}</b></div>
    <div class="dim">목표 ${fmtTime(dest.targetTimeSec * 1000, false)} · 내 최고 ${best ? fmtTime(best) : '없음'}</div>
    <div>속도: <b>${(flight.speed * 3.6).toFixed(0)}</b> km/h
      <span class="dim">/ 이 고도 최고 ${(maxSpeedAt(flight.pos.y - F.planeGroundYM) * 3.6).toFixed(0)}</span></div>
    <div>고도: <b>${(flight.pos.y - F.planeGroundYM).toFixed(0)}</b> m
      <span class="dim">${vs > 0.3 ? '▲' : vs < -0.3 ? '▼' : ''} ${Math.abs(vs).toFixed(1)} m/s</span></div>
    <div>스로틀: ${(input.throttle * 100).toFixed(0)}% · ${LABEL[mode]}</div>
    <div class="bar"><div style="width:${input.throttle * 100}%"></div></div>
    ${extra}`;

  let msg = '';
  if (!paused) {
    if (phoneLost) msg = '📱 연결 끊김 — 폰을 다시 접속하세요';
    else if (run.phase === 'ready') msg = mode === 'phone' ? '스로틀을 올리면 출발 — 기록 시작!' : 'Shift(또는 E)로 스로틀을 올리면 출발 — 기록 시작!';
    else if (run.phase === 'rollout') msg = flight.speed > 0 && input.throttle > 0 ? '스로틀을 0으로 내려 완전히 멈추세요' : '';
    else if (run.phase === 'flying') {
      if (flight.onGround && flight.speed < F.takeoffSpeedMps && input.throttle < F.takeoffSpeedMps / F.maxSpeedMps)
        msg = '스로틀을 더 올려야 이륙할 수 있어요';
      else if (dist < gameplay.guide.landingHintM) msg = `${dest.name} 활주로에 천천히, 수평으로 내려앉으세요`;
      // 건물 근접 경고: 지붕보다 낮게 가까이 붙으면
      const nb = !flight.onGround && nearestBuilding(flight, getWorldBuildings());
      if (nb && nb.distM < gameplay.collision.warnDistanceM && flight.pos.y < nb.building.h + 5) msg = '⚠ 건물 주의!';
      // 실속 직전 경고 + 폰 약진동 (1초마다)
      if (!flight.onGround && flight.speed < F.takeoffSpeedMps + F.stallWarnMarginMps) {
        msg = 'STALL ⚠ 속도를 올리세요';
        if (now - lastStallBuzz > 1000) { lastStallBuzz = now; sources[mode].notify({ t: 'vibrate', pattern: [40] }); }
      }
    }
  }
  message.textContent = msg;
  message.classList.toggle('warn', msg.startsWith('STALL') || msg.startsWith('⚠'));
  phoneBox.style.display = phoneLost && !paused ? 'block' : 'none';
}

let toastTimer;
function showToast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').textContent = '', 4000);
}

// ---------------------------------------------------------------------
// 결과 / 게임 오버
// ---------------------------------------------------------------------
function showResult() {
  const dest = destinationOf(run);
  const restartKey = mode === 'phone' ? '폰의 "다시 시작" 또는 R' : 'R';
  if (run.phase === 'landed') {
    const ms = elapsedMs(run, performance.now());
    const prev = getBest(run.destId, run.program);
    const isBest = saveBest(run.destId, run.program, ms);
    const target = dest.targetTimeSec * 1000;
    $('resultTitle').textContent = `🛬 ${dest.name} 착륙 성공!`;
    $('resultBody').innerHTML = `
      <div class="big">${fmtTime(ms)}</div>
      <div>목표 ${fmtTime(target, false)} — ${ms <= target ? '✔ 목표 시간 안에 도착!' : `${fmtTime(ms - target)} 늦었어요`}</div>
      <div>${isBest ? (prev ? `🎉 최고 기록 갱신! (이전 ${fmtTime(prev)})` : '🎉 첫 기록!') : `내 최고 기록 ${fmtTime(prev)}`}</div>
      <div class="dim">접지 하강 ${run.touchdown.sinkMps.toFixed(1)} m/s · 접지 속도 ${(run.touchdown.speedMps * 3.6).toFixed(0)} km/h</div>`;
  } else {
    $('resultTitle').textContent = '💥 게임 오버';
    $('resultBody').innerHTML = `
      <div class="reason">${run.reason}</div>
      <div>기록 없음 · 비행 시간 ${fmtTime(elapsedMs(run, performance.now()))}</div>
      <div class="dim">${restartKey}로 다시 도전</div>`;
  }
  $('result').classList.remove('hidden');
}

$('retryBtn').onclick = () => { document.activeElement?.blur(); restartRun(); };
$('menuBtn').onclick = () => openSetup(2);

// ---------------------------------------------------------------------
// 시작 메뉴: ① 플레이 방법 → ② 코스 선택
// ---------------------------------------------------------------------
const setup = $('setup');
const modeTabs = document.querySelectorAll('#modeTabs [data-mode]');
const programTabs = document.querySelectorAll('#programTabs [data-program]');
let step = 1;

function qrDataUrl(text) {
  const qr = qrcode(0, 'M');   // 0 = 크기 자동, M = 오류 정정 15%
  qr.addData(text);
  qr.make();
  return qr.createDataURL(4, 2);
}

let lastQrCode = null;
function renderPhonePane() {
  const st = phone.status;
  const ready = !!phone.peer?.open;
  if (ready && phone.code !== lastQrCode) {
    lastQrCode = phone.code;
    const img = qrDataUrl(phone.controllerUrl());
    $('qrImg').src = img;
    phoneBox.querySelector('img').src = img;
  }
  $('roomCode').textContent = ready ? phone.code : '-----';
  phoneBox.querySelector('.code').textContent = ready ? phone.code : '';
  $('phoneUrl').textContent = new URL('controller.html', location.href).href.split('?')[0];
  const el = $('phoneStatus');
  el.textContent = {
    starting: '연결 준비 중...',
    waiting:  '폰 접속 기다리는 중...',
    connected: `✔ 폰 연결됨 · 지연 ${phone.rtt ?? '--'} ms`,
    lost:     '연결 끊김 — 폰에서 다시 접속하세요',
    error:    phone.error,
  }[st];
  el.className = 'status' + (st === 'connected' ? ' ok' : st === 'error' || st === 'lost' ? ' bad' : '');
}

// 키보드 조작표는 gameplay.json의 키 배치에서 만듦
const KEY_LABEL = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift', ShiftRight: 'Shift' };
const keyName = code => KEY_LABEL[code] ?? code.replace(/^Key|^Digit/, '');
const keys = list => [...new Set(list.map(keyName))].map(k => `<kbd>${k}</kbd>`).join(' ');
{
  const K = gameplay.keyboard;
  $('keyTable').innerHTML = [
    [keys(K.rollLeft) + ' / ' + keys(K.rollRight), '좌우로 기울이기(롤) → 기울인 쪽으로 선회'],
    [keys(K.pitchUp) + ' / ' + keys(K.pitchDown), '기수 올리기(상승) / 내리기(하강)'],
    [keys(K.throttleUp) + ' / ' + keys(K.throttleDown), '스로틀 올리기 / 내리기. 올리면 출발, 0이면 브레이크'],
    [keys(K.quizAnswers), '퀴즈 답 고르기 (5단계에서)'],
    [keys(K.restart), '같은 코스 다시 시작'],
    ['<kbd>Esc</kbd>', '메뉴 열기 (시간은 계속 흐름)'],
  ].map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join('');
}

// 목적지 버튼은 한 번만 만들고, 이후엔 내용·선택 표시만 바꿈
// (메뉴는 0.2초마다 갱신되는데, 버튼을 매번 새로 만들면 누르는 도중에 버튼이 바뀌어 클릭이 사라짐)
const destButtons = new Map();
function renderDestList() {
  for (const d of destinations) {
    let b = destButtons.get(d.id);
    if (!b) {
      b = document.createElement('button');
      b.onclick = () => { choice.dest = d.id; updateSetupUI(); };
      $('destList').appendChild(b);
      destButtons.set(d.id, b);
    }
    const best = getBest(d.id, choice.program);
    const open = isOpen(d.id);
    const html = `<b>${d.name}</b> <span class="dim">${d.region}</span><br>
      목표 ${fmtTime(d.targetTimeSec * 1000, false)}<br>
      ${open ? `최고 ${best ? fmtTime(best) : '-'}` : '<span class="dim">아직 열리지 않았어요</span>'}`;
    if (b.dataset.html !== html) { b.innerHTML = html; b.dataset.html = html; }   // 바뀐 게 있을 때만
    b.disabled = !open;
    b.classList.toggle('active', d.id === choice.dest);
  }
}

const runInProgress = () => ['ready', 'flying', 'rollout'].includes(run.phase);

function updateSetupUI() {
  const title = `진영님! ${PROGRAMS[choice.program]} 10분 남았어요!`;
  $('title').textContent = '✈ ' + title;
  document.title = title;
  for (const s of document.querySelectorAll('.steps span')) s.classList.toggle('on', +s.dataset.step === step);
  $('step1').style.display = step === 1 ? '' : 'none';
  $('step2').style.display = step === 2 ? '' : 'none';

  for (const t of modeTabs) t.classList.toggle('active', t.dataset.mode === choice.mode);
  $('phonePane').style.display = choice.mode === 'phone' ? '' : 'none';
  $('keyboardPane').style.display = choice.mode === 'keyboard' ? '' : 'none';
  const ok = sources[choice.mode].ready;
  $('nextBtn').disabled = !ok;
  $('nextBtn').textContent = ok ? '다음: 코스 선택 →' : '폰을 먼저 연결하고 폰에서 "시작"을 누르세요';

  for (const t of programTabs) t.classList.toggle('active', t.dataset.program === choice.program);
  renderDestList();
  const same = mode === choice.mode && run.destId === choice.dest && run.program === choice.program;
  $('resumeBtn').style.display = runInProgress() && same ? '' : 'none';
  $('startBtn').disabled = !ok || !choice.dest;
  $('startBtn').textContent = runInProgress() ? '처음부터 다시 시작' : '비행 시작';
}

// 메뉴가 열려 있는 동안 연결 상태·지연 실시간 갱신. 2단계에서 폰이 끊기면 1단계로 돌아감
setInterval(() => {
  if (setup.classList.contains('hidden')) return;
  renderPhonePane();
  if (step === 2 && !sources[choice.mode].ready) step = 1;
  updateSetupUI();
}, 200);

function openSetup(atStep = 1) {
  paused = true;
  keyboard.enabled = false;
  if (mode) choice.mode = mode;
  step = atStep === 2 && sources[choice.mode].ready ? 2 : 1;
  $('result').classList.add('hidden');
  updateSetupUI();
  setup.classList.remove('hidden');
}
function closeSetup() {
  setup.classList.add('hidden');
  document.activeElement?.blur();   // 버튼에 포커스가 남으면 Space/Enter가 버튼을 눌러버림
  keyboard.enabled = true;          // R(다시 시작)은 폰 모드에서도 받음. 조종은 mode가 keyboard일 때만 씀
  paused = false;
  if (run.phase === 'landed' || run.phase === 'gameover') showResult();
}

for (const t of modeTabs) t.onclick = () => { choice.mode = t.dataset.mode; updateSetupUI(); };
for (const t of programTabs) t.onclick = () => { choice.program = t.dataset.program; updateSetupUI(); };
$('nextBtn').onclick = () => { step = 2; updateSetupUI(); };
$('backBtn').onclick = () => { step = 1; updateSetupUI(); };
$('resumeBtn').onclick = closeSetup;
$('startBtn').onclick = () => {
  mode = choice.mode;
  clearTimeout(resultTimer);
  view.clearExplosion();
  resetThrottles();
  startRun(run, flight, choice.dest, choice.program);
  view.setDestination(choice.dest);
  view.snapCamera(flight);
  closeSetup();
};
addEventListener('keydown', e => {
  if (e.code !== 'Escape') return;
  if (setup.classList.contains('hidden')) openSetup(run.destId ? 2 : 1);
  else if ($('resumeBtn').style.display !== 'none') closeSetup();
});

phone.start();
renderPhonePane();
updateSetupUI();
