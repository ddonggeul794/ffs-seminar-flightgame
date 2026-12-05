// PC 게임 진입점: 플레이 방법 선택 → 코스 선택 → 비행(고리 → 퀴즈 → 부스터) → 결과
import qrcode from 'qrcode-generator';
import { createScene } from './game/scene.js';
import { maxSpeedAt } from './game/flight.js';
import { startRun, stepRun, elapsedMs, rawElapsedMs, destinationOf, recordQuizAnswer, startQuizEffect, boostMul, boostCountAfterCorrect, pauseTimer, resumeTimer } from './game/run.js';
import { createPlayer, resetPlayerQuiz, syncPose } from './game/player.js';
import { createFixedStep, capturePose, lerpPose } from './game/loop.js';
import { ringsWithin } from './game/rings.js';
import { activeVerses, loadVerses, versesLoading, versesError, verseSets, defaultVerseSet, verseSetTitle } from './supabase/verses.js';
import { setName } from './quiz/verseSets.js';
import { createAdminVerses } from './ui/adminVerses.js';
import { createQuizDeck, canQuiz } from './quiz/quiz.js';
import { createQuizView } from './ui/quizView.js';
import { destinations, isOpen, headingToCompass } from './game/world.js';
import { getWorldBuildings } from './game/city.js';
import { nearestBuilding } from './game/collision.js';
import { createRadar } from './ui/radar.js';
import { KeyboardInput } from './input/KeyboardInput.js';
import { PhoneInput } from './input/PhoneInput.js';
import { MultiRoom } from './net/MultiRoom.js';
import { createLobby } from './ui/lobby.js';
import { createRace } from './game/race.js';
import { createSplitHud } from './ui/splitHud.js';
import { supabase } from './supabase/client.js';
import { account, initAccount, signOut, updateNickname } from './supabase/account.js';
import { getBest, saveRun, loadMyBests } from './supabase/records.js';
import { saveMatch } from './supabase/host.js';
import { createMatchHistory } from './ui/matchHistory.js';
import { createAdminUsers } from './ui/adminUsers.js';
import { createLogin } from './ui/login.js';
import { createRanking } from './ui/ranking.js';
import { createDesignTab } from './ui/designTab.js';
import { createTitleScreen } from './ui/titleScreen.js';
import { addHelpButton } from './ui/help.js';
import { getDesign, adoptLocalDesign } from './supabase/design.js';
import { updateEngine, sfx, isMuted, setMuted } from './game/sound.js';
import gameplay from '../config/gameplay.json';

const $ = id => document.getElementById(id);
const F = gameplay.flight;
const QZ = gameplay.quiz;
const BO = gameplay.booster;
const PROGRAMS = { worship: '예배', seminar: '세미나', milk: '밀크' };

// ---------------------------------------------------------------------
// 입력 소스
// ---------------------------------------------------------------------
const keyboard = new KeyboardInput();
const phone = new PhoneInput();
const sources = { keyboard, phone };
const LABEL = { keyboard: '⌨ 키보드', phone: '📱 폰' };

// 메뉴에서 고른 값 (시작을 눌러야 적용)
// sets: 프로그램마다 고른 회차 (안 골랐으면 기본 회차)
const choice = { mode: 'phone', program: 'seminar', dest: destinations.find(d => isOpen(d.id))?.id, sets: {} };
let mode = null;              // 지금 비행에 쓰는 입력

export function fmtTime(ms, cs = true) {
  const t = Math.max(0, ms) / 1000, m = Math.floor(t / 60), s = t - m * 60;
  return cs ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------
// 게임 상태와 루프
// 상태는 플레이어 배열 (멀티 명세 M0). 싱글 = 1명. 퀴즈·상태 메시지는 입력 모드와 상관없이 폰으로 (link)
// PC 화면(HUD·메뉴·결과)은 me() = P1 기준 (화면 분할은 M2)
// ---------------------------------------------------------------------
const view = createScene(document.body);
const players = [createPlayer({ slot: 1, link: phone })];
const me = () => players[0];
const sim = createFixedStep(gameplay.sim);
let paused = true;            // 메뉴가 열려 있으면 물리 정지 (타이머는 계속 흐름)
view.snapCamera(me().flight);

let lastTime = performance.now();
requestAnimationFrame(frame);

function frame(now) {
  const frameS = Math.max(0, (now - lastTime) / 1000);
  const dt = Math.min(frameS, 0.05);   // 입력·화면 효과용 (탭 전환 등으로 dt가 튀지 않게) [s]
  lastTime = now;

  // 멀티 레이스 중엔 싱글 대신 레이스가 물리·화면을 맡음 (race.js)
  if (race.active) {
    updateEngine(false, 0, 0, false);
    race.frame(now, frameS, dt);
    requestAnimationFrame(frame);
    return;
  }

  for (const src of Object.values(sources)) src.update(dt);
  const p = me(), { run } = p;
  const input = p.input;

  // 다시 시작: 폰은 폰 안에서 한 번 더 확인하고 보냄. 키보드 R은 비행 중이면 두 번 눌러야 함
  const phoneRestart = phone.takeRestart(), keyRestart = keyboardRestart(keyboard.takeRestart(), now);
  const restartReq = phoneRestart || keyRestart;
  // 퀴즈 답은 매 프레임 꺼냄 (퀴즈가 아닐 때 누른 숫자 키가 남아 있다가 다음 문제에 쓰이지 않게)
  const kbAnswer = keyboard.takeQuizAnswer();
  const phoneAnswerId = phone.quizAnswerId, phoneAnswer = phone.takeQuizAnswer();

  const live = !paused && !!input && !!run.destId;
  if (live) {
    if (restartReq) restartRun();
    const quiz = p.quiz.active;
    if (quiz) {
      // 퀴즈 중: 그 사람 비행(물리)은 멈추고 타이머만 흐름
      if (quiz.stage === 'question') {
        if (kbAnswer != null) answerQuiz(p, kbAnswer);
        else if (phoneAnswer != null && phoneAnswerId === quiz.id) answerQuiz(p, phoneAnswer);
      }
      stepQuiz(p, now);
    }
  }
  // 물리: 화면 프레임과 따로 고정 간격으로 (퀴즈 중인 플레이어는 건너뜀)
  const alpha = sim.advance(live ? frameS : 0, h => { for (const pl of players) stepPlayer(pl, h, now); });

  // 엔진 소리·부스터 효과 (메뉴·퀴즈 중·끝난 뒤엔 엔진 끔)
  const flyingNow = !paused && !p.quiz.active && !!input && ['ready', 'flying', 'rollout'].includes(run.phase);
  updateEngine(flyingNow, input?.throttle ?? 0, p.flight.speed, run.boosts.length > 0);
  view.setEffects({ boosts: run.destId ? run.boosts.length : 0, slow: !!(run.destId && run.slow) });
  for (const pl of players) {
    sendPhaseIfChanged(pl, now);
    if (!paused && pl.run.destId) sendNextQuiz(pl, now);
  }

  view.render(lerpPose(p.prevPose, p.flight, alpha, p.pose), dt, !paused);
  drawHUD(input, now);
  requestAnimationFrame(frame);
}

// 물리 한 단계 (고정 간격 h [s]). 먼저 지금 자세를 직전 자세로 저장 (움직이지 않는 플레이어도 → 화면이 떨리지 않게)
function stepPlayer(p, h, now) {
  const { run, flight } = p;
  capturePose(flight, p.prevPose);
  if (paused || !p.input || !run.destId || p.quiz.active) return;
  const wasAir = !flight.onGround, boostsBefore = run.boosts.length;
  const ev = stepRun(run, flight, p.input, h, now);
  if (wasAir && flight.onGround && ev !== 'crash') sfx.touchdown();
  if (run.boosts.length < boostsBefore && !run.slow) { sfx.boostEnd(); p.input.notify({ t: 'vibrate', pattern: [30] }); }   // 부스터 하나가 끝남
  if (ev === 'crash') onCrash(p);
  else if (ev === 'landed') onLanded(p);
  else if (ev === 'ring') {
    sfx.ring();
    view.ringBurst(run.lastRing);
    if (p.quiz.upcoming) startQuiz(p, now);   // 구절이 없으면(upcoming 없음) 고리만 통과
  }
}

// 기록이 흐르는 중(비행·활주)에 R을 누르면 확인 문구를 띄우고, 3초 안에 R을 한 번 더 눌러야 실제로 다시 시작
// R이 아닌 다른 키를 누르면 취소
let restartConfirmUntil = 0;
function keyboardRestart(pressed, now) {
  if (!pressed) return false;
  if (!['flying', 'rollout'].includes(me().run.phase) || now < restartConfirmUntil) { restartConfirmUntil = 0; return true; }
  restartConfirmUntil = now + 3000;
  return false;
}
addEventListener('keydown', e => { if (!gameplay.keyboard.restart.includes(e.code)) restartConfirmUntil = 0; });

function restartRun() {
  const { run } = me();
  beginRun(run.destId, run.program, run.verseSet);
  $('result').classList.add('hidden');
}

// 새 판 준비 (비행 시작·다시 시작 공통)
function beginRun(destId, program, verseSet) {
  view.clearExplosion();
  resetThrottles();
  const d = getDesign();
  view.setPlane(d.model, d.color);   // 디자인 탭에서 고른 비행기
  const verses = activeVerses(program, verseSet);   // 판 도중 구절이 줄어도 그 판은 처음 읽은 것으로
  for (const p of players) {
    p.input = sources[mode];
    clearTimeout(p.resultTimer);
    startRun(p.run, p.flight, destId, program);
    p.run.verseSet = verseSet;   // 이 판의 구절 회차 (기록에도 남김)
    p.run.save = null;           // 착륙 기록 저장 상태 (한 판에 한 번만 저장)
    resetPlayerQuiz(p, canQuiz(verses) ? createQuizDeck(verses) : null);
    prepareNextQuiz(p);
    syncPose(p);
  }
  view.setCollectedRings(me().run.collected);
  restartConfirmUntil = 0;
  quizView.hide();
  view.snapCamera(me().flight);
}

// ---------------------------------------------------------------------
// 퀴즈 (명세 5.9): 고리 통과 → 문제(타이머 흐름) → 답 → 결과 0.5초 → "부스트 온!" 1초 → 비행 재개 + 효과
// 답한 순간부터 재개까지(조정 시간)는 타이머가 멈춤 (2026-12-05 사용자 요청)
// ---------------------------------------------------------------------
// 퀴즈 상태는 플레이어마다 p.quiz (player.js). 다음 문제(upcoming)는 어느 고리를 지나든 나올 것으로 미리 정해 두고 폰에도 미리 보내 둠
// → 고리를 지날 때는 짧은 state 메시지만으로 폰이 바로 문제를 띄움 (답은 폰에 안 보냄)
const quizView = createQuizView({ onChoice: i => answerQuiz(me(), i) });
const fmtMul = m => '×' + +m.toFixed(2);
const effectText = (ok, stacks) => ok
  ? `🚀 부스터 +${Math.round(BO.boostBonusPerStack * 100)}% (${BO.boostDurationS}초)` +
    (stacks > 1 ? ` · ${stacks}개 겹쳐서 최고 속도 ${fmtMul(boostMul(stacks))}` : '') +
    (stacks < BO.boostMaxStacks ? ` · ${BO.boostDurationS}초 안에 또 맞히면 겹쳐져요` : ' (최대)')
  : `🐢 역부스터 — 부스터가 사라지고 ${BO.slowDurationS}초 동안 속도 감소 + 조종 둔화`;

function prepareNextQuiz(p) {
  const Q = p.quiz;
  Q.upcoming = Q.deck ? { id: 'q' + (++Q.seq), q: Q.deck.next() } : null;
  Q.lastNextSend = 0;
}
function sendNextQuiz(p, now) {
  const Q = p.quiz;
  if (!Q.upcoming || now - Q.lastNextSend < 1000) return;
  Q.lastNextSend = now;
  const { id, q } = Q.upcoming;
  p.link.send({ t: 'quizNext', quizId: id, type: q.type, title: q.title, prompt: q.prompt, choices: q.choices });
}

function startQuiz(p, now) {
  const Q = p.quiz;
  Q.active = { ...Q.upcoming, stage: 'question' };
  prepareNextQuiz(p);
  quizView.showQuestion(Q.active.q, mode);
  p.input.notify({ t: 'vibrate', pattern: [60] });
  sendPhaseIfChanged(p, now);
  sendQuizToPhone(p);
  Q.lastSend = now;
}

function answerQuiz(p, choice) {
  const quiz = p.quiz.active;
  if (paused || !quiz || quiz.stage !== 'question') return;
  if (!(choice >= 0 && choice < quiz.q.choices.length)) return;
  quiz.choice = choice;
  quiz.correct = choice === quiz.q.answer;   // 정답 판정은 PC에서만
  quiz.stacks = quiz.correct ? boostCountAfterCorrect(p.run) : 0;   // 재개 후 부스터 개수
  recordQuizAnswer(p.run, quiz.correct);
  quiz.correct ? sfx.correct() : sfx.wrong();
  pauseTimer(p.run, performance.now());
  quiz.stage = 'result';
  quiz.until = performance.now() + QZ.resultShowMs;
  quizView.showResult(quiz.q, choice, quiz.correct, effectText(quiz.correct, quiz.stacks), quiz.correct ? `🚀 부스터! −${QZ.correctTimeBonusS}초` : '🐢 역부스터');
  p.input.notify({ t: 'vibrate', pattern: quiz.correct ? [60] : [200, 80, 200] });
  p.quiz.lastSend = 0;   // 결과를 바로 폰에 보냄
}

function stepQuiz(p, now) {
  const quiz = p.quiz.active;
  if (quiz.stage === 'result' && now >= quiz.until) {
    quiz.stage = 'countdown';   // 재개 대기 (숫자 없이 "부스트 온!" 큰 글자)
    quiz.until = now + QZ.resumeWaitMs;
    quizView.showResume(quiz.correct);
  }
  if (quiz.stage === 'countdown') {
    if (now >= quiz.until) {
      startQuizEffect(p.run, quiz.correct);   // 효과 시간은 재개한 순간부터
      quiz.correct ? sfx.boostOn() : sfx.slowOn();
      resumeTimer(p.run, now);
      p.quiz.active = null;
      quizView.hide();
      return;
    }
  }
  // 데이터 채널이 메시지를 잃을 수 있어서 주기적으로 다시 보냄 (폰은 같은 quizId를 한 번만 처리)
  if (now - p.quiz.lastSend > QZ.resendMs) { p.quiz.lastSend = now; sendQuizToPhone(p); }
}

function sendQuizToPhone(p) {
  const quiz = p.quiz.active;
  if (!quiz) return;
  const { id, q } = quiz;
  if (quiz.stage !== 'countdown') {
    p.link.send({ t: 'quiz', quizId: id, type: q.type, title: q.title, prompt: q.prompt, choices: q.choices });
  }
  if (quiz.stage === 'result') {
    p.link.send({ t: 'quizResult', quizId: id, correct: quiz.correct, effect: quiz.correct ? 'boost' : 'slow', answer: q.answer,
      stacks: quiz.stacks, bonusS: quiz.correct ? QZ.correctTimeBonusS : 0, mul: quiz.correct ? +boostMul(quiz.stacks).toFixed(2) : BO.slowSpeedMul });
  }
}

// 새 판은 항상 스로틀 0에서 (폰 슬라이더도 0으로 내림)
function resetThrottles() {
  for (const src of Object.values(sources)) src.resetThrottle();
}

// 충돌: 폭발을 잠깐 보여 준 뒤 게임 오버 화면
function onCrash(p) {
  p.input.notify({ t: 'vibrate', pattern: [300, 100, 300] });
  view.explode(p.run.crashPos);
  sfx.crash();
  clearTimeout(p.resultTimer);
  p.resultTimer = setTimeout(() => { if (p.run.phase === 'gameover' && !paused) showResult(); }, gameplay.collision.explosionDelayMs);
}
function onLanded(p) {
  p.input.notify({ t: 'vibrate', pattern: [80, 60, 80] });
  sfx.landed();
  saveLanding(p);
  showResult();
}

// 착륙 기록 저장 (서버면 Edge Function이 검증 후 저장, 오프라인이면 이 브라우저에만). 결과가 오면 결과 화면을 다시 그림
function saveLanding(p) {
  const { run } = p;
  const now = performance.now();
  const thisRun = run.save = { state: 'saving' };
  saveRun({
    route: run.destId, program: run.program, verseSet: run.verseSet,
    timeMs: elapsedMs(run, now), rawTimeMs: rawElapsedMs(run, now),
    quizCorrect: run.quizCorrect, quizTotal: run.quizTotal, inputMode: mode,
  }).then(res => {
    if (run.save !== thisRun) return;   // 그 사이 새 판이 시작됨
    run.save = { state: res.ok ? 'done' : 'error', ...res };
    if (!$('result').classList.contains('hidden') && run.phase === 'landed') showResult();
  });
}

// 폰에 현재 단계 알림 (lobby | flying | quiz | countdown | result | gameover). 메시지가 빠질 수 있어 1초마다 다시 보냄
function sendPhaseIfChanged(p, now = performance.now()) {
  const { run } = p, quiz = p.quiz.active;
  const phase = paused ? 'lobby'
    : run.phase === 'landed' ? 'result'
    : run.phase === 'gameover' ? 'gameover'
    : quiz ? (quiz.stage === 'countdown' ? 'countdown' : 'quiz') : 'flying';
  if (phase === p.lastPhase && now - p.lastPhaseSent < 1000) return;
  p.lastPhase = phase;
  p.lastPhaseSent = now;
  p.link.send(phase === 'quiz' ? { t: 'state', phase, quizId: quiz.id } : { t: 'state', phase });
}
// 폰이 새로 붙으면 현재 단계·퀴즈를 다시 보내도록
phone.onChange = () => {
  for (const p of players) if (p.link === phone) { p.lastPhase = null; p.quiz.lastSend = 0; p.quiz.lastNextSend = 0; }
  renderPhonePane();
  updateSetupUI();
};

// ---------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------
const hud = $('hud'), message = $('message'), phoneBox = $('phoneBox');
const radar = createRadar($('radar'));
let radarFrame = 0, lastStallBuzz = 0;

function drawHUD(input, now) {
  const { run, flight } = me(), quiz = me().quiz.active;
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
  if (radarFrame++ % 2 === 0) {
    const R = gameplay.radar.rangeM;
    radar.draw(flight, dest, getWorldBuildings().within(flight.pos.x, flight.pos.z, R), ringsWithin(flight.pos.x, flight.pos.z, R), run.collected);
  }
  // 부스터/역부스터 남은 시간
  drawEffects();
  $('timer').textContent = fmtTime(elapsedMs(run, now)) + (run.bonusMs ? ` (−${run.bonusMs / 1000}초)` : '');

  const phoneLost = mode === 'phone' && !phone.ready;
  let extra = '';
  if (mode === 'phone') {
    extra = phoneLost
      ? '<div class="dim">📱 연결 끊김 — 조종 중립</div>'
      : `<div class="dim">지연 ${phone.rtt ?? '--'} ms${phone.sensorOk ? '' : ' · ⚠ 폰 센서 없음'}</div>`;
  }
  const best = getBest(run.destId, run.program);
  const setTitle = verseSetTitle(run.program, run.verseSet);
  const vs = flight.vy;
  hud.innerHTML = `
    <div>${PROGRAMS[run.program]} ${setName(run.program, run.verseSet)} · 서울 → <b>${dest.name}</b></div>
    ${setTitle ? `<div class="dim hudTitle">${escapeHtml(setTitle)}</div>` : ''}
    <div class="dim">목표 ${fmtTime(dest.targetTimeSec * 1000, false)} · 내 최고 ${best ? fmtTime(best) : '없음'}</div>
    <div>속도: <b>${(flight.speed * 3.6).toFixed(0)}</b> km/h
      <span class="dim">/ 이 고도 최고 ${(maxSpeedAt(flight.pos.y - F.planeGroundYM) * flight.speedMul * 3.6).toFixed(0)}</span></div>
    <div>고도: <b>${(flight.pos.y - F.planeGroundYM).toFixed(0)}</b> m
      <span class="dim">${vs > 0.3 ? '▲' : vs < -0.3 ? '▼' : ''} ${Math.abs(vs).toFixed(1)} m/s</span></div>
    <div>스로틀: ${(input.throttle * 100).toFixed(0)}% · ${LABEL[mode]}</div>
    <div class="dim">퀴즈 ${run.quizCorrect}/${run.quizTotal} 맞힘 · 분홍 고리를 지나면 퀴즈</div>
    <div class="bar"><div style="width:${input.throttle * 100}%"></div></div>
    ${extra}`;

  let msg = '';
  if (!paused && !quiz) {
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
        if (now - lastStallBuzz > 1000) { lastStallBuzz = now; input.notify({ t: 'vibrate', pattern: [40] }); sfx.stall(); }
      }
    }
  }
  if (now < restartConfirmUntil) msg = '정말 다시 할까요? R을 한 번 더 누르면 처음부터 (다른 키 = 취소)';
  message.textContent = msg;
  message.classList.toggle('warn', msg.startsWith('STALL') || msg.startsWith('⚠'));
  phoneBox.style.display = phoneLost && !paused ? 'block' : 'none';
}

// 부스터는 하나에 한 줄씩 (최대 3줄, 그 이상은 "+N"). 위 = 가장 오래 남은 것. 맨 아래 = 합친 최고 속도 배율
const MAX_BOOST_LINES = 3;
function drawEffects() {
  const { run } = me();
  let html = '';
  if (run.slow) {
    html = `<div class="slow">🐢 역부스터 · 조종 둔화 · ${Math.ceil(run.slow.remainS)}초</div>`;
  } else if (run.boosts.length) {
    const list = [...run.boosts].sort((a, b) => b.remainS - a.remainS);
    const pct = Math.round(BO.boostBonusPerStack * 100);
    html = list.slice(0, MAX_BOOST_LINES)
      .map(b => `<div class="boost">🚀 부스터 +${pct}% · ${Math.ceil(b.remainS)}초</div>`).join('');
    if (list.length > MAX_BOOST_LINES) html += `<div class="boost more">+${list.length - MAX_BOOST_LINES}</div>`;
    if (list.length > 1) html += `<div class="total">최고 속도 ${fmtMul(boostMul(list.length))}</div>`;
  }
  const el = $('effectBadge');
  if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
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
  const { run } = me();
  const dest = destinationOf(run);
  const restartKey = mode === 'phone' ? '폰의 "다시 시작" 또는 R' : 'R';
  if (run.phase === 'landed') {
    const ms = elapsedMs(run, performance.now());
    const target = dest.targetTimeSec * 1000;
    $('resultTitle').textContent = `🛬 ${dest.name} 착륙 성공!`;
    $('resultBody').innerHTML = `
      <div class="big">${fmtTime(ms)}</div>
      <div>목표 ${fmtTime(target, false)} — ${ms <= target ? '✔ 목표 시간 안에 도착!' : `${fmtTime(ms - target)} 늦었어요`}</div>
      ${saveStatusHtml(run.save)}
      <div>퀴즈 ${run.quizCorrect}/${run.quizTotal} 맞힘${run.bonusMs ? ` · 실제 비행 ${fmtTime(rawElapsedMs(run, performance.now()))} − 정답 보너스 ${run.bonusMs / 1000}초` : ''}</div>
      <div class="dim">접지 하강 ${run.touchdown.sinkMps.toFixed(1)} m/s · 접지 속도 ${(run.touchdown.speedMps * 3.6).toFixed(0)} km/h</div>`;
  } else {
    $('resultTitle').textContent = '💥 게임 오버';
    $('resultBody').innerHTML = `
      <div class="reason">${run.reason}</div>
      <div>기록 없음 · 비행 시간 ${fmtTime(rawElapsedMs(run, performance.now()))} · 퀴즈 ${run.quizCorrect}/${run.quizTotal}</div>
      <div class="dim">${restartKey}로 다시 도전</div>`;
  }
  $('result').classList.remove('hidden');
}

// 기록 저장 결과 줄: 저장 중 / 최고 기록·순위 / 게스트 안내 / 실패
function saveStatusHtml(sv) {
  if (!sv || sv.state === 'saving') return '<div class="dim">기록 저장 중...</div>';
  if (sv.state === 'error') return `<div class="reason">⚠ 기록 저장 실패: ${escapeHtml(sv.error)}</div>`;
  const prev = sv.prevBestMs;
  let html = `<div>${sv.isBest ? (prev ? `🎉 최고 기록 갱신! (이전 ${fmtTime(prev)})` : '🎉 첫 기록!') : `내 최고 기록 ${fmtTime(prev)}`}</div>`;
  if (sv.offline) html += '<div class="dim">오프라인 모드 — 이 브라우저에만 저장됐어요</div>';
  else if (sv.guest) html += '<div class="dim">게스트 기록은 순위에 올라가지 않아요 (카카오·이메일로 로그인하면 올라가요)</div>';
  else if (sv.rank) html += `<div>🏆 이 경로·프로그램 순위 <b>${sv.rank}위</b></div>`;
  return html;
}
const escapeHtml = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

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

// 도움말 ? 버튼 (HELP_TEXT.md): 처음 화면 = 전부, 혼자 하기 메뉴 = 혼자 하기, 같이 하기 로비 = 같이 하기
addHelpButton($('titleScreen'), 'all', { className: 'tsHelp' });
addHelpButton(document.querySelector('.setupHead'), 'single', { before: $('homeBtn') });
addHelpButton(document.querySelector('.lobbyPanel'), 'multi', { className: 'lobbyHelp' });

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
    [keys(K.quizAnswers), '퀴즈 답 고르기 (마우스 클릭도 가능)'],
    [keys(K.restart), '같은 코스 다시 시작 (비행 중엔 두 번 눌러야 함)'],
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

const runInProgress = () => ['ready', 'flying', 'rollout'].includes(me().run.phase);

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

  // 구절이 4개 미만인 프로그램은 퀴즈(A·C)를 만들 수 없어 고를 수 없음 (명세 5.9)
  // 구절은 7단계부터 서버(운영자가 올린 것). 오프라인 모드는 예시 구절
  // 회차 단위: 출제 켜진 구절이 4개 이상인 회차가 하나라도 있으면 그 프로그램을 고를 수 있음
  const usable = p => verseSets(p).some(s => s.usable);
  const usableList = [...programTabs].map(t => t.dataset.program).filter(usable);
  if (!usable(choice.program) && usableList.length) choice.program = usableList[0];   // 고를 수 없는 프로그램이면 되는 것으로
  for (const t of programTabs) {
    const ok = usable(t.dataset.program);
    t.disabled = !ok;
    t.title = ok ? '' : `출제할 구절이 ${QZ.minVerses}개 미만이에요`;
    t.classList.toggle('active', t.dataset.program === choice.program);
  }
  const off = [...programTabs].filter(t => t.disabled).map(t => t.textContent);
  const note = versesLoading() ? '구절을 불러오는 중...'
    : versesError() ? `${versesError()} — 메뉴를 다시 열면 다시 시도해요`
    : off.length ? `${off.join('·')}: 출제할 구절이 ${QZ.minVerses}개 미만이라 아직 고를 수 없어요${account.isAdmin ? ' (구절 관리 탭에서 올려 주세요)' : ''}` : '';
  if ($('programNote').textContent !== note) $('programNote').textContent = note;
  const verseSet = renderSetSelect();
  renderDestList();
  const { run } = me();
  const same = mode === choice.mode && run.destId === choice.dest && run.program === choice.program && run.verseSet === verseSet;
  $('resumeBtn').style.display = runInProgress() && same ? '' : 'none';
  $('startBtn').disabled = !ok || !choice.dest || !verseSet || !canQuiz(activeVerses(choice.program, verseSet));
  $('startBtn').textContent = runInProgress() ? '처음부터 다시 시작' : '비행 시작';
  renderUserBar();
}

// ---------------------------------------------------------------------
// 메인 화면 탭 (명세 11장) + 로그인한 사용자 줄
// ---------------------------------------------------------------------
let tab = 'fly';
const TAB_SECTIONS = { fly: 'tabFly', design: 'tabDesign', admin: 'tabAdmin', records: 'tabRecords', users: 'tabUsers' };
const ADMIN_TABS = ['admin', 'records', 'users'];   // 운영자에게만 보이는 탭 (구절 관리, 기록 관리, 계정 관리)
// 순위는 두 곳: 처음 화면 "순위"(보기만) / 메인 메뉴 "기록 관리" 탭(운영자, 삭제) — 2026-12-05 사용자 요청
const ranking = createRanking({ fmtTime, root: $('rankSingle') });
const recordsAdmin = createRanking({ fmtTime, root: $('recordsAdmin'), editable: true, showMine: false });
const matchHistory = createMatchHistory({ root: $('rankMulti'), fmtTime });
const matchAdmin = createMatchHistory({ root: $('recordsMulti'), fmtTime, editable: true });
const usersAdmin = createAdminUsers({ root: $('usersAdmin') });
function showTab(name) {
  if (ADMIN_TABS.includes(name) && !account.isAdmin) name = 'fly';
  tab = name;
  for (const [k, id] of Object.entries(TAB_SECTIONS)) $(id).style.display = k === tab ? '' : 'none';
  document.querySelector('#setup > .panel').classList.toggle('wide', ADMIN_TABS.includes(tab));
  for (const b of document.querySelectorAll('#mainTabs [data-tab]')) b.classList.toggle('active', b.dataset.tab === tab);
  if (tab === 'admin') adminVerses.show();
  if (tab === 'records') { recordsAdmin.show(choice.program, choice.dest); matchAdmin.show(); }
  if (tab === 'users') usersAdmin.show();
  if (tab === 'design') designTab.show(); else designTab.hide();
}
const designTab = createDesignTab({ onChange: d => view.setPlane(d.model, d.color) });
const adminVerses = createAdminVerses({ onChanged: () => loadVerses().then(updateSetupUI) });
for (const b of document.querySelectorAll('#mainTabs [data-tab]')) b.onclick = () => showTab(b.dataset.tab);

let userBarKey = '';
function renderUserBar() {
  const p = account.profile;
  const key = supabase ? (p ? `${p.nickname}|${p.is_guest}|${p.role}` : 'none') : 'offline';
  if (key === userBarKey) return;   // 바뀐 게 있을 때만 (0.2초마다 불림)
  userBarKey = key;
  $('userName').innerHTML = !supabase ? '오프라인 모드 — 기록은 이 브라우저에만 저장돼요'
    : !p ? '' : p.is_guest ? `게스트 <b>${escapeHtml(p.nickname)}</b> · 기록이 순위에 안 올라가요`
    : `<b>${escapeHtml(p.nickname)}</b>님${p.role === 'admin' ? ' (운영자)' : ''}`;
  $('nickBtn').style.display = p && !p.is_guest ? '' : 'none';
  $('logoutBtn').style.display = p ? '' : 'none';
  $('adminTabBtn').style.display = account.isAdmin ? '' : 'none';
  $('recordsTabBtn').style.display = account.isAdmin ? '' : 'none';
  $('usersTabBtn').style.display = account.isAdmin ? '' : 'none';
  if (ADMIN_TABS.includes(tab) && !account.isAdmin) showTab('fly');
}
$('nickBtn').onclick = async () => {
  const nick = prompt('새 닉네임 (순위에 표시, 20자까지)', account.profile?.nickname ?? '')?.trim();
  if (!nick) return;
  try { await updateNickname(nick.slice(0, 20)); } catch (e) { alert(e.message); }
};
$('logoutBtn').onclick = async () => {
  if (account.isGuest && !confirm('게스트로 로그아웃하면 지금까지의 게스트 기록에 다시 들어올 수 없어요. 로그아웃할까요?')) return;
  await signOut();
};

// 로그인 흐름: 서버 설정이 있으면 로그인(게스트 가능)부터. 로그인되면 내 최고 기록을 읽고 메인 화면
const login = createLogin();
account.onChange = async () => {
  if (account.user) { login.hide(); adoptLocalDesign(); updateSetupUI(); await Promise.all([loadMyBests(), loadVerses()]); }   // 이름 줄은 바로, 최고 기록·구절은 읽어 온 뒤
  else login.show();
  if (ADMIN_TABS.includes(tab) && !account.isAdmin) showTab('fly');   // 운영자가 아닌 계정으로 바뀌면 관리 화면 닫기
  if (tab === 'design') designTab.refresh();
  if (!runInProgress()) { const d = getDesign(); view.setPlane(d.model, d.color); }   // 계정마다 저장된 비행기
  updateSetupUI();
};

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
  if (account.user) loadVerses().then(updateSetupUI);   // 운영자가 그 사이 바꿨을 수 있으니 메뉴를 열 때마다 다시 읽음
  updateSetupUI();
  setup.classList.remove('hidden');
}
function closeSetup() {
  setup.classList.add('hidden');
  document.activeElement?.blur();   // 버튼에 포커스가 남으면 Space/Enter가 버튼을 눌러버림
  keyboard.enabled = true;          // R(다시 시작)은 폰 모드에서도 받음. 조종은 mode가 keyboard일 때만 씀
  paused = false;
  // 메뉴를 연 사이 재개 대기가 끝나 있으면 갑자기 재개되므로 대기를 처음부터 (타이머는 계속 멈춤)
  const { run } = me(), quiz = me().quiz.active;
  if (quiz?.stage === 'countdown') { quiz.until = performance.now() + QZ.resumeWaitMs; quizView.showResume(quiz.correct); }
  if (run.phase === 'landed' || run.phase === 'gameover') showResult();
}

for (const t of modeTabs) t.onclick = () => { choice.mode = t.dataset.mode; updateSetupUI(); };
for (const t of programTabs) t.onclick = () => { choice.program = t.dataset.program; updateSetupUI(); };
$('setSelect').onchange = e => { choice.sets[choice.program] = e.target.value; updateSetupUI(); };

// 회차 고르기 (예배·세미나 = 날짜, 밀크 = 화). 목록이 바뀔 때만 option을 다시 만듦 (열려 있는 목록이 닫히지 않게)
// 반환: 지금 고른 회차 (고를 수 있는 게 없으면 null)
let setSelectKey = '';
function renderSetSelect() {
  const sets = verseSets(choice.program);
  const def = defaultVerseSet(choice.program);
  let cur = choice.sets[choice.program];
  if (!sets.some(s => s.label === cur && s.usable)) cur = choice.sets[choice.program] = def;   // 없어졌거나 4개 미만이 되면 기본으로
  const sel = $('setSelect');
  const key = choice.program + '|' + def + '|' + sets.map(s => s.label + ':' + s.count + ':' + s.title).join(',');
  if (key !== setSelectKey) {
    setSelectKey = key;
    sel.innerHTML = sets.map(s => `<option value="${s.label}"${s.usable ? '' : ' disabled'}>${setName(choice.program, s.label)}${s.title ? ' · ' + escapeHtml(s.title) : ''} · ${s.count}구절${
      s.label === def ? ' (기본)' : ''}${s.usable ? '' : ` — ${QZ.minVerses}개 미만`}</option>`).join('') || '<option value="">올린 회차가 없어요</option>';
  }
  if (cur && sel.value !== cur) sel.value = cur;
  sel.disabled = !cur;
  // 고른 회차 제목을 크게 (목록 글자는 잘릴 수 있어서)
  const title = cur ? sets.find(s => s.label === cur)?.title ?? '' : '';
  if ($('setTitleText').textContent !== title) $('setTitleText').textContent = title;
  return cur ?? null;
}
$('nextBtn').onclick = () => { step = 2; updateSetupUI(); };
$('backBtn').onclick = () => { step = 1; updateSetupUI(); };
$('resumeBtn').onclick = closeSetup;
$('startBtn').onclick = () => {
  mode = choice.mode;
  view.setDestination(choice.dest);
  beginRun(choice.dest, choice.program, renderSetSelect());
  closeSetup();
};
// 소리 켜고 끄기: M 키 또는 메뉴의 버튼
function renderMuteBtn() { $('muteBtn').textContent = isMuted() ? '🔇 소리 꺼짐' : '🔊 소리 켜짐'; }
$('muteBtn').onclick = () => { setMuted(!isMuted()); renderMuteBtn(); };
renderMuteBtn();
addEventListener('keydown', e => {
  if (!gameplay.keyboard.mute.includes(e.code) || e.repeat || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  setMuted(!isMuted());
  renderMuteBtn();
  showToast(isMuted() ? '🔇 소리 꺼짐 (M으로 다시 켜기)' : '🔊 소리 켜짐');
});
addEventListener('keydown', e => {
  if (e.code !== 'Escape' || titleScreen.isOpen() || lobby.isOpen() || race.active) return;
  if (setup.classList.contains('hidden')) openSetup(me().run.destId ? 2 : 1);
  else if ($('resumeBtn').style.display !== 'none') closeSetup();
});

// ---------------------------------------------------------------------
// 같이 하기 (멀티 명세 3·4장): 처음 화면의 멀티플레이 → 로그인 없이 로비. 로비를 열면 방(PeerJS)을 새로 열고, 처음 화면으로 가면 닫음
// 로비가 열린 동안 메뉴(#setup)는 가려 두고 물리는 계속 멈춤 (paused 그대로). 로비는 로그인 화면보다 위에 뜸
// ---------------------------------------------------------------------
const room = new MultiRoom();
const multiCourse = { program: choice.program, dest: choice.dest };   // 멀티 코스 (싱글 선택에서 시작, 따로 바뀜)
// 멀티 구절 회차: 로비 코스 화면에서 고름 (기본 = 싱글과 같은 기본 회차). 구절은 로그인 없이 읽힘 (RLS: 출제 켜진 것)
const multiQuiz = {
  loading: versesLoading,
  /** [{ label, text(목록 글자), title, usable }] */
  sets: program => verseSets(program).map(s => ({
    label: s.label, title: s.title, usable: s.usable,
    text: `${setName(program, s.label)}${s.title ? ' · ' + s.title : ''} · ${s.count}구절${s.usable ? '' : ` — ${QZ.minVerses}개 미만`}`,
  })),
  defaultSet: defaultVerseSet,
};
const lobby = createLobby({
  room, qrDataUrl, onBack: goHome, onSolo: closeLobby, onStart: startRace,
  programs: PROGRAMS, destinations: destinations.filter(d => isOpen(d.id)), course: multiCourse, fmtTime, quiz: multiQuiz,
});

// 멀티 레이스: 로비 [출발 ▶] → 화면 분할 비행 → 결과 [한 판 더 → 코스 선택] / [로비로] / [나가기 → 처음 화면]
const race = createRace({ view, sfx, saveMatch, hud: createSplitHud({
  root: $('splitHud'), fmtTime,
  onAgain: () => endRace('course'),
  onLobby: () => endRace('slots'),
  onExit: () => { endRace('slots'); goHome(); },
}) });
room.onLeaveRace = slot => race.playerLeft(slot);
room.onRaceMessage = (slot, msg) => race.message(slot, msg);
function startRace({ program, destId, verseSet }) {
  const seats = room.players;
  if (seats.length < gameplay.multi.minPlayers || !verseSet) return;
  lobby.hide();
  quizView.hide();
  room.startRace();
  race.start({ seats, destId, program, verseSet, verses: verseSet ? activeVerses(program, verseSet) : [] });
}
/** to = 'course'(한 판 더: 준비 유지) | 'slots'(로비로) */
function endRace(to = 'slots') {
  race.stop();
  room.endRace({ keepReady: to === 'course' });
  // 싱글 화면(로비 뒤)을 원래 목적지·카메라로
  view.setDestination(me().run.destId || choice.dest);
  view.snapCamera(me().flight);
  lobby.show(to);
}
function openLobby() {
  room.open();
  loadVerses();   // 로그인 안 해도 멀티 퀴즈 구절을 읽음
  setup.classList.add('hidden');
  lobby.show();
}
function closeLobby() {
  if (!lobby.isOpen()) return;
  lobby.hide();
  room.close();
  setup.classList.remove('hidden');   // 싱글플레이로 다시 들어오면 메뉴가 보이게
  updateSetupUI();
}

// 기록 순위: 처음 화면의 "순위" 버튼으로 타이틀 위에 열림 (로그인 없이 순위표, 로그인했으면 내 기록 전체도)
function openRank() {
  $('rankScreen').classList.remove('hidden');
  showRankMode(rankMode);
}
// 싱글플레이 순위 / 멀티플레이 게임 기록 (방 단위, matchHistory.js)
let rankMode = 'single';
function showRankMode(m) {
  rankMode = m;
  for (const b of document.querySelectorAll('#rankMode [data-mode]')) b.classList.toggle('active', b.dataset.mode === m);
  $('rankSingle').style.display = m === 'single' ? '' : 'none';
  $('rankMulti').style.display = m === 'multi' ? '' : 'none';
  if (m === 'single') ranking.show(choice.program, choice.dest);
  else matchHistory.show();
}
for (const b of document.querySelectorAll('#rankMode [data-mode]')) b.onclick = () => showRankMode(b.dataset.mode);
function closeRank() { $('rankScreen').classList.add('hidden'); }

// 처음 화면으로 (로그인·메인 메뉴·로비·순위 어디서든). 로비면 방을 닫음. 싱글 메뉴·비행 상태는 그대로 두고 덮기만
function goHome() {
  closeLobby();
  closeRank();
  document.activeElement?.blur();
  titleScreen.show();
}
$('homeBtn').onclick = goHome;
$('loginHomeBtn').onclick = goHome;
$('rankHomeBtn').onclick = goHome;

// 처음엔 타이틀 화면. 그 아래에 로그인/메인이 계정 상태대로 준비돼 있음
// 싱글플레이 = 타이틀만 걷힘 (로그인 안 했으면 로그인 화면, 했으면 메인) / 멀티플레이 = 로비 / 순위 = 위에 겹쳐 열림
const titleScreen = createTitleScreen({ onSingle: () => updateSetupUI(), onMulti: openLobby, onRank: openRank });
titleScreen.show();

phone.start();
renderPhonePane();
updateSetupUI();
if (supabase) initAccount();

// 개발 서버에서만: 브라우저 자동 테스트용 (배포 빌드에는 안 들어감)
if (import.meta.env.DEV) window.__game = {
  players, keyboard, phone, room, race, view, ringsWithin, account,
  get flight() { return me().flight; }, get run() { return me().run; }, get quiz() { return me().quiz.active; },
  onLanded: () => onLanded(me()),
};
