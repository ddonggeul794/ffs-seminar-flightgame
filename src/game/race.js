// 멀티 레이스 (멀티 명세 6·7장): 출발 카운트다운 → 각자 비행(고리 → 그 사람만 퀴즈 → 아이템) → 모두 끝나면 결과
// 플레이어 = 로비 자리(MultiRoom slot). 입력·메시지는 그 자리의 SlotInput (재접속해도 같은 객체라 이어서 조종)
// 물리는 싱글과 같은 고정 간격 (프레임이 떨어져도 기록이 같음). 화면은 칸마다 (scene.renderSplit + splitHud)
//
// M3 규칙
// - 퀴즈: 사람마다 따로 섞은 문제 뭉치. 퀴즈 중엔 그 사람 비행만 멈추고(타이머는 흐름) 다른 사람은 계속
// - 퀴즈 효과(멀티): 정답 = 부스터 +quizBoostBonus + 아이템 1개 / 오답 = wrongSlowS초 감속. 기록 시간은 건드리지 않음
// - 아이템은 PC가 관리 (폰은 보여주기·사용 요청만). 얼음·저길보세요 대상 = 나를 뺀, 아직 날고 있는 사람 중 내 번호 활주로까지 가장 가까운 사람
//   대상이 퀴즈 중(또는 얼음·회전 중)이면 끝난 뒤 걸림. 얼어 있는데 얼음을 또 맞으면 남은 시간을 iceS초로 다시 채움
// - 충돌·착륙 실패·시간 초과는 그 사람만 끝. 끝난 사람은 폰의 "관전 모드로 전환"으로 날고 있는 사람을 따라봄
// - 기록(타이머)은 출발 카운트다운이 끝난 순간 모두 같이 시작 (2026-12-06 사용자 요청 — 스로틀을 늦게 올려도 시간은 흐름)
// - 제한 시간 = 목표 시간 × timeLimitMultiplier, 출발 신호부터
import { createPlayer, resetPlayerQuiz, syncPose } from './player.js';
import { createFixedStep, capturePose, lerpPose } from './loop.js';
import { startRun, stepRun, rawElapsedMs } from './run.js';
import { setRunwayLanes, airportById, laneAirport } from './world.js';
import { createQuizDeck, canQuiz } from '../quiz/quiz.js';
import { ITEMS, pickItem } from './items.js';
import gameplay from '../../config/gameplay.json';

const MU = gameplay.multi;
const QZ = gameplay.quiz;
const LIVE = ['ready', 'flying', 'rollout'];   // 아직 끝나지 않은 run 단계
const isLive = p => LIVE.includes(p.run.phase);

// saveMatch(m) → Promise<{ id } | { offline } | { error }>: 끝난 방 결과를 서버에 (main.js → supabase/host.js). 없으면 저장 안 함
export function createRace({ view, hud, sfx, saveMatch = null }) {
  let r = null;      // 진행 중인 레이스
  let raceNo = 0;    // 퀴즈 id 앞에 붙임 (폰이 같은 id를 한 번만 처리하므로 판이 바뀌어도 겹치지 않게)

  const dest = () => airportById(r.destId);
  const distLeft = p => { const a = laneAirport(dest(), p.slot); return Math.hypot(a.x - p.flight.pos.x, a.z - p.flight.pos.z); };
  const cs = ms => Math.round(ms / 10);   // 화면에 보이는 단위(1/100초)로 같은 기록 판단

  /**
   * 순위. 도착한 사람(기록순, 같은 기록은 같은 등수 · 퀴즈 정답 많은 순으로 정렬) → 날고 있는 사람(남은 거리순) → 끝난 사람
   * final = 결과 화면용: 도착한 사람만 등수, 나머지는 null
   */
  function standings(now, final = false) {
    const landed = r.players.filter(p => p.run.phase === 'landed')
      .map(p => ({ p, timeMs: rawElapsedMs(p.run, now) }))
      .sort((a, b) => cs(a.timeMs) - cs(b.timeMs) || b.p.run.quizCorrect - a.p.run.quizCorrect);
    landed.forEach((s, i) => { s.place = i > 0 && cs(landed[i - 1].timeMs) === cs(s.timeMs) ? landed[i - 1].place : i + 1; });
    const flying = r.players.filter(isLive).sort((a, b) => distLeft(a) - distLeft(b)).map(p => ({ p, timeMs: null }));
    const out = r.players.filter(p => p.run.phase === 'gameover').map(p => ({ p, timeMs: null }));
    const rest = [...flying, ...out];
    rest.forEach((s, i) => { s.place = final ? null : landed.length + i + 1; });
    return [...landed, ...rest];
  }

  // ---------------- 퀴즈 (사람마다) ----------------
  function prepareNextQuiz(p) {
    const Q = p.quiz;
    Q.upcoming = Q.deck ? { id: `r${raceNo}q${++Q.seq}`, q: Q.deck.next() } : null;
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
    p.input.notify({ t: 'vibrate', pattern: [60] });
    p.lastPhase = null;   // 단계(퀴즈)를 바로 알림
    Q.lastSend = 0;
  }
  function answerQuiz(p, choice, now) {
    const quiz = p.quiz.active;
    if (!(choice >= 0 && choice < quiz.q.choices.length)) return;
    quiz.choice = choice;
    quiz.correct = choice === quiz.q.answer;   // 정답 판정은 PC에서만
    p.run.quizTotal++;
    if (quiz.correct) { p.run.quizCorrect++; quiz.item = addItem(p); }   // 아이템은 답한 순간 (결과 화면에 보여 줌)
    quiz.correct ? sfx.correct() : sfx.wrong();
    quiz.stage = 'result';
    quiz.until = now + QZ.resultShowMs;
    p.input.notify({ t: 'vibrate', pattern: quiz.correct ? [60] : [200, 80, 200] });
    p.quiz.lastSend = 0;
  }
  function stepQuiz(p, now) {
    const quiz = p.quiz.active;
    if (quiz.stage === 'question') {
      const id = p.input.quizAnswerId, a = p.input.takeQuizAnswer();
      if (a != null && id === quiz.id) answerQuiz(p, a, now);
    } else p.input.takeQuizAnswer();
    if (quiz.stage === 'result' && now >= quiz.until) {
      quiz.stage = 'countdown';   // 재개 대기 ("부스트 온!" 큰 글자)
      quiz.until = now + QZ.resumeWaitMs;
      p.lastPhase = null;
    }
    if (quiz.stage === 'countdown' && now >= quiz.until) {
      const fx = p.fx;
      if (quiz.correct) { fx.qboost = MU.quizBoostDurationS; fx.slow = 0; sfx.boostOn(); }   // 다시 맞히면 세기는 그대로, 시간만 처음부터
      else { fx.qboost = 0; fx.slow = MU.wrongSlowS; sfx.slowOn(); }
      p.quiz.active = null;
      p.lastPhase = null;
      return;
    }
    // 데이터 채널이 메시지를 잃을 수 있어서 주기적으로 다시 보냄 (폰은 같은 quizId를 한 번만 처리)
    if (now - p.quiz.lastSend > QZ.resendMs) { p.quiz.lastSend = now; sendQuizToPhone(p); }
  }
  function sendQuizToPhone(p) {
    const quiz = p.quiz.active;
    if (!quiz) return;
    const { id, q } = quiz;
    if (quiz.stage !== 'countdown') p.link.send({ t: 'quiz', quizId: id, type: q.type, title: q.title, prompt: q.prompt, choices: q.choices });
    if (quiz.stage === 'result') {
      p.link.send({ t: 'quizResult', quizId: id, correct: quiz.correct, answer: q.answer, multi: true, item: quiz.item ?? null,
        boostPct: Math.round(MU.quizBoostBonus * 100), boostS: MU.quizBoostDurationS, slowS: MU.wrongSlowS });
    }
  }

  // ---------------- 아이템 ----------------
  function addItem(p) {
    const id = pickItem(MU.itemWeights);
    p.items.push(id);
    if (p.items.length > MU.maxItems) p.items.shift();   // 꽉 차면 가장 먼저 얻은 것이 빠짐
    p.itemsKey = '';
    return id;
  }
  const busy = p => !!(p.quiz.active || p.fx.ice > 0 || p.fx.turn);
  const canUse = p => r.phase === 'racing' && (p.run.phase === 'flying' || p.run.phase === 'rollout') && !busy(p);
  /** 얼음·저길보세요 대상: 나를 뺀, 아직 끝나지 않은 사람 중 자기 번호 활주로까지 가장 가까운 사람 */
  function targetOf(p) {
    let best = null, bd = Infinity;
    for (const o of r.players) {
      if (o === p || !isLive(o)) continue;
      const d = distLeft(o);
      if (d < bd) { bd = d; best = o; }
    }
    return best;
  }
  function banner(p, text, cls, now) { p.banner = { text, cls, until: now + MU.hitBannerMs }; }

  function useItem(p, msg, now) {
    const id = Number.isInteger(msg.id) ? msg.id : 0;
    p.itemsKey = '';   // 결과(ack)를 바로 다시 보냄
    if (id && id <= p.lastUseId) return;   // 다시 온 같은 요청
    if (id) p.lastUseId = id;
    // 폰 화면과 PC 목록이 그 사이 달라졌을 수 있어서 (새 아이템이 들어와 밀림) 번호와 종류가 맞는지 확인
    let idx = Number.isInteger(msg.slot) ? msg.slot : -1;
    if (msg.item && p.items[idx] !== msg.item) idx = p.items.indexOf(msg.item);
    const item = p.items[idx];
    if (!item || !canUse(p)) return;
    const def = ITEMS[item];
    if (def.targetsOther) {
      const t = targetOf(p);
      if (!t) return;
      hit(t, item, p, now);
      banner(p, `${def.icon} ${def.name} → P${t.slot} ${t.nickname}`, 'used', now);
    } else {
      p.fx.iboost = MU.itemBoostS;   // 다시 쓰면 시간만 처음부터
      banner(p, `${def.icon} 천사 부스터 +${Math.round(MU.itemBoostBonus * 100)}%!`, 'used', now);
      sfx.boostOn();
      p.input.notify({ t: 'vibrate', pattern: [40] });
    }
    p.items.splice(idx, 1);
  }

  // 대상에게 걸기: 퀴즈·얼음·회전 중이면 끝난 뒤로 미룸 (얼음 위에 얼음은 바로 다시 채움)
  function hit(t, item, from, now) {
    if (item === 'ice' && t.fx.ice > 0 && !t.quiz.active) { t.fx.ice = MU.iceS; announceHit(t, item, from, now); return; }
    if (busy(t)) { t.fx.pending.push({ item, from }); return; }
    applyHit(t, { item, from }, now);
  }
  function applyHit(t, { item, from }, now) {
    if (!isLive(t)) return;
    if (item === 'ice') { t.fx.ice = MU.iceS; sfx.freeze(); }
    else {
      const f = t.flight;
      // 기울어 있던 쪽으로 돌림 (수평이면 왼쪽)
      t.fx.turn = { t: 0, total: MU.lookThereTurnSec, from: f.heading, bank0: f.bank, dir: f.bank > 0.02 ? -1 : 1 };
      sfx.poke();
    }
    announceHit(t, item, from, now);
  }
  function announceHit(t, item, from, now) {
    const def = ITEMS[item];
    banner(t, `P${from.slot}의 ${def.icon} ${def.name}!`, 'hit', now);
    t.input.notify({ t: 'vibrate', pattern: [200, 80, 200] });
    const msg = { t: 'hit', item, from: from.slot, fromName: from.nickname, id: ++t.hitSeq };
    t.link.send(msg);
    setTimeout(() => t.link.send(msg), 300);   // 메시지가 빠질 수 있어 한 번 더 (폰은 id로 한 번만)
  }
  // 저길보세요: 그 자리(한 점)에서 기수를 반대로 천천히. 이동·낙하 없음, 조종 무시. 속도는 그대로라 다 돌면 반대로 날아감
  function stepTurn(p, h) {
    const t = p.fx.turn, f = p.flight;
    t.t += h;
    const k = Math.min(1, t.t / t.total), e = k * k * (3 - 2 * k);
    f.heading = t.from + t.dir * Math.PI * e;
    f.bank = t.bank0 * (1 - e);
    f.vy = 0;
    if (k >= 1) p.fx.turn = null;
  }

  function sendItems(p, now) {
    const t = r.phase === 'racing' ? targetOf(p) : null;
    const msg = { t: 'items', items: p.items, ack: p.lastUseId, can: canUse(p), target: !!t };
    const key = JSON.stringify(msg);
    if (key === p.itemsKey && now - p.itemsSent < MU.resendMs) return;
    p.itemsKey = key;
    p.itemsSent = now;
    p.link.send(msg);
  }

  // ---------------- 끝난 사람 ----------------
  function endPlayer(p, outcome, reason, now) {
    Object.assign(p.run, { phase: 'gameover', reason, endAt: now, crashPos: { ...p.flight.pos } });
    p.outcome = outcome;
    p.flight.frozen = true;
    p.flight.speed = 0;
    p.quiz.active = null;
    p.fx.pending = [];
    p.lastPhase = null;
  }
  // 관전: 날고 있는 사람 중 cur 다음 사람 (없으면 null). 순서 = 칸 순서
  function nextFlying(p, cur) {
    const list = r.players;
    const start = list.indexOf(cur ?? p);
    for (let k = 1; k <= list.length; k++) {
      const o = list[(start + k) % list.length];
      if (o !== p && isLive(o)) return o;
    }
    return null;
  }

  // ---------------- 물리 한 단계 ----------------
  function step(p, i, h, now) {
    capturePose(p.flight, p.prevPose);
    if (r.phase !== 'racing' || !isLive(p) || p.quiz.active) return;   // 퀴즈 중엔 그 사람 비행만 멈춤 (타이머는 흐름)
    const fx = p.fx, f = p.flight;
    if (fx.ice > 0) { fx.ice = Math.max(0, fx.ice - h); if (!fx.ice) p.lastPhase = null; return; }   // 얼음: 위치·자세 고정, 다 녹으면 같은 속도로 다시
    if (fx.turn) { stepTurn(p, h); return; }
    if (fx.pending.length) { applyHit(p, fx.pending.shift(), now); if (fx.ice || fx.turn) return; }

    // 속도 배율: 정답 부스터 + 아이템 부스터는 더함, 오답 감속은 곱함. 남은 시간은 출발한 뒤 비행 중에만 줄어듦
    f.speedMul = (1 + (fx.qboost > 0 ? MU.quizBoostBonus : 0) + (fx.iboost > 0 ? MU.itemBoostBonus : 0)) * (fx.slow > 0 ? MU.wrongSlowSpeedMul : 1);
    f.controlMul = 1;
    if (p.run.phase !== 'ready') {
      const hadBoost = fx.qboost > 0 || fx.iboost > 0;
      fx.qboost = Math.max(0, fx.qboost - h);
      fx.iboost = Math.max(0, fx.iboost - h);
      fx.slow = Math.max(0, fx.slow - h);
      if (hadBoost && !fx.qboost && !fx.iboost) p.input.notify({ t: 'vibrate', pattern: [30] });
    }

    const wasAir = !f.onGround;
    const ev = stepRun(p.run, f, p.input, h, now);
    if (wasAir && f.onGround && ev !== 'crash') sfx.touchdown();
    if (ev === 'crash') {
      p.outcome = 'crash';
      view.explode(p.run.crashPos, i);
      sfx.crash();
      p.input.notify({ t: 'vibrate', pattern: [300, 100, 300] });
    } else if (ev === 'landed') {
      p.outcome = 'landed';
      sfx.landed();
      p.input.notify({ t: 'vibrate', pattern: [80, 60, 80] });
    } else if (ev === 'ring') {
      sfx.ring();
      view.ringBurst(p.run.lastRing);
      if (p.quiz.upcoming) startQuiz(p, now);   // 구절이 없으면(upcoming 없음) 고리만 통과
    }
  }

  // ---------------- 폰에 단계 알림 ----------------
  // 바뀌면 바로, 아니면 resendMs마다 (메시지가 빠질 수 있음)
  //   countdown(n = 출발 숫자) | flying | quiz | countdown(퀴즈 재개 대기) | frozen(n = 남은 초) | finished(도착) | gameover | spectating | result(레이스 끝)
  function phaseMsg(p, now, placeOf) {
    const { run } = p, quiz = p.quiz.active;
    if (r.phase === 'countdown') return { phase: 'countdown', n: Math.max(0, Math.ceil((r.goAt - now) / 1000)) };
    if (r.phase === 'finished') return { phase: 'result' };
    if (!isLive(p)) {
      if (p.spectating) {
        const w = p.watch;
        return { phase: 'spectating', watch: w ? { slot: w.slot, nickname: w.nickname } : null, flying: r.players.filter(o => o !== p && isLive(o)).length };
      }
      return run.phase === 'landed'
        ? { phase: 'finished', timeMs: Math.round(rawElapsedMs(run, now)), place: placeOf.get(p) ?? null }
        : { phase: 'gameover', reason: run.reason, outcome: p.outcome };
    }
    if (quiz) return quiz.stage === 'countdown' ? { phase: 'countdown' } : { phase: 'quiz', quizId: quiz.id };
    if (p.fx.ice > 0) return { phase: 'frozen', n: Math.ceil(p.fx.ice) };
    return { phase: 'flying' };
  }
  function sendPhase(p, now, placeOf) {
    const m = { t: 'state', ...phaseMsg(p, now, placeOf) };
    const key = JSON.stringify(m);
    if (key === p.lastPhase && now - p.lastPhaseSent < MU.resendMs) return;
    p.lastPhase = key;
    p.lastPhaseSent = now;
    p.link.send(m);
  }
  // 결과 (레이스가 끝난 뒤 resendMs마다, 폰이 saved로 답할 때까지). 방 결과 저장이 끝나야 보냄 (sessionId가 있어야 폰이 기록을 저장)
  //   폰은 받은 결과를 자기 토큰으로 submit-multi-run에 저장. 저장 실패는 폰이 보관했다 다시 시도
  function sendResult(p, now) {
    if (p.saved || r.save.state === 'saving' || now - p.resultSent < MU.resendMs) return;
    p.resultSent = now;
    p.link.send({ t: 'result', sessionId: r.save.id ?? null, saveError: r.save.error ?? null, offline: !!r.save.offline,
      slot: p.slot, route: r.destId, program: r.program, ...p.result });
  }
  // 방 결과 저장 (match_sessions). results = 최종 순위
  function saveResults(now) {
    const wall = t => new Date(Date.now() - (now - t));   // performance.now 시각 → 실제 시각
    const m = {
      route: r.destId, program: r.program, verseSet: r.verseSet, startedAt: wall(r.goAt), endedAt: new Date(),
      results: r.results.map(s => ({
        slot: s.p.slot, user_id: s.p.seat.userId, nickname: s.p.nickname, outcome: s.p.result.outcome,
        time_ms: s.p.result.timeMs, place: s.p.result.place, quiz_correct: s.p.result.quizCorrect, quiz_total: s.p.result.quizTotal,
      })),
    };
    const race = r;
    if (!saveMatch) { race.save = { state: 'done', offline: true }; return; }
    race.save = { state: 'saving' };
    saveMatch(m).then(res => { race.save = { state: 'done', ...res }; }, e => { race.save = { state: 'done', error: e.message ?? String(e) }; });
  }

  return {
    get active() { return !!r; },
    get state() { return r; },

    /**
     * seats = 출발 순간 로비에 앉은 자리들 (MultiRoom slot: slot·nickname·color·plane·input). 칸 순서 = 자리 순서
     * 자리 번호 = 서울·목적지 활주로 번호. verses = 이번 판 구절 (사람마다 따로 섞어 출제)
     */
    start({ seats, destId, program, verseSet = null, verses = [], now = performance.now() }) {
      raceNo++;
      const quizOk = canQuiz(verses);
      const players = seats.map(s => {
        const p = createPlayer({ slot: s.slot, input: s.input, link: s.input });
        Object.assign(p, {
          seat: s, nickname: s.nickname, color: s.color,
          items: [], itemsKey: '', itemsSent: 0, lastUseId: 0, lastSpecId: 0, hitSeq: 0,
          fx: { qboost: 0, iboost: 0, slow: 0, ice: 0, turn: null, pending: [] },
          banner: null, spectating: false, watch: null, outcome: null, left: false,
          result: null, resultSent: 0, saved: false,
        });
        resetPlayerQuiz(p, quizOk ? createQuizDeck(verses) : null);   // 덱마다 Math.random으로 따로 섞음 → 순서·유형·선지 순서가 사람마다 다름
        prepareNextQuiz(p);
        return p;
      });
      setRunwayLanes(MU.maxPlayers);
      const laneColors = Array.from({ length: MU.maxPlayers }, (_, i) => seats.find(s => s.slot === i + 1)?.color ?? null);
      view.setMulti(players.map(p => ({ lane: p.slot, model: p.seat.plane.model, color: p.seat.plane.color, nickname: p.nickname, slotColor: p.color })), laneColors);
      view.setDestination(destId);
      view.clearExplosion();
      players.forEach((p, i) => {
        startRun(p.run, p.flight, destId, program, p.slot);
        p.run.manualFx = true;   // 부스터·감속은 이 파일이 정함 (run.js의 싱글 부스터 계산을 건너뜀)
        syncPose(p);
        p.input.resetThrottle();   // 폰 슬라이더를 0으로 (0을 확인하기 전엔 스로틀 0으로 봄)
        p.input.takeQuizAnswer();
        view.snapCamera(p.flight, i);
      });
      r = {
        players, destId, program, verseSet, quizOk,
        phase: 'countdown',                       // countdown → racing → finished
        goAt: now + MU.countdownS * 1000,         // 출발 신호 시각
        limitMs: airportById(destId).targetTimeSec * 1000 * MU.timeLimitMultiplier,
        allDoneAt: 0, lastCount: null, results: null, save: { state: 'none' },   // save = 방 결과 저장 { state: none|saving|done, id?, error?, offline? }
        sim: createFixedStep(gameplay.sim),
      };
      hud.build(players);
    },

    /** 매 프레임 (main.js frame에서 싱글 대신) */
    frame(now, frameS, dt) {
      for (const p of r.players) p.input.update(dt);   // 끊기면 0.5초 뒤 조종 중립 (RemoteInput)
      if (r.phase === 'countdown') {
        const n = Math.max(0, Math.ceil((r.goAt - now) / 1000));
        if (n !== r.lastCount) { r.lastCount = n; sfx.count(n === 0); }
        if (now >= r.goAt) {
          r.phase = 'racing';
          for (const p of r.players) p.run.startAt = r.goAt;   // 모두 같은 순간부터 기록
        }
      }
      if (r.phase === 'racing') {
        // 제한 시간: 아직 끝나지 않은 사람은 시간 초과
        if (now - r.goAt >= r.limitMs) for (const p of r.players) if (isLive(p)) endPlayer(p, 'timeout', '⏰ 시간 초과', now);
        for (const p of r.players) if (p.quiz.active) stepQuiz(p, now);
      }
      const alpha = r.sim.advance(r.phase === 'racing' ? frameS : 0, h => r.players.forEach((p, i) => step(p, i, h, now)));

      if (r.phase === 'racing' && !r.players.some(isLive)) {
        if (!r.allDoneAt) r.allDoneAt = now;
        if (now - r.allDoneAt > MU.endDelayMs) {
          r.phase = 'finished';
          r.results = standings(now, true);
          for (const s of r.results) {
            const run = s.p.run;
            s.p.result = { outcome: s.p.outcome ?? (run.phase === 'landed' ? 'landed' : 'crash'), timeMs: s.timeMs != null ? Math.round(s.timeMs) : null,
              place: s.place, quizCorrect: run.quizCorrect, quizTotal: run.quizTotal, players: r.players.length };
          }
          saveResults(now);
        }
      }

      // 관전 중인데 따라보던 사람이 끝나면 다음 사람 (없으면 내 칸으로)
      for (const p of r.players) if (p.watch && !isLive(p.watch)) p.watch = nextFlying(p, p.watch);

      const st = standings(now);
      const placeOf = new Map(st.map(s => [s.p, s.place]));
      for (const p of r.players) {
        sendPhase(p, now, placeOf);
        sendItems(p, now);
        if (r.phase !== 'finished' && isLive(p)) sendNextQuiz(p, now);
        if (r.phase === 'finished') sendResult(p, now);
      }

      const rects = hud.rects();
      const idx = new Map(r.players.map((p, i) => [p, i]));
      const poses = r.players.map(p => lerpPose(p.prevPose, p.flight, alpha, p.pose));
      view.renderSplit(r.players.map((p, i) => {
        const fx = p.fx, live = isLive(p);
        return {
          pose: poses[i], rect: rects[i], collected: p.run.collected,
          watch: p.watch ? idx.get(p.watch) : i,   // 관전: 이 칸에 다른 사람 시점
          fx: live ? { boosts: (fx.qboost > 0) + (fx.iboost > 0), slow: fx.slow > 0, ice: fx.ice > 0, angel: fx.iboost > 0, devil: fx.ice > 0 ? 'ice' : fx.turn ? 'turn' : null, flying: !busy(p) } : null,
        };
      }), dt);
      hud.draw(r, r.results ?? st, now);
    },

    /** 폰에서 아이템 사용 / 관전 요청 (MultiRoom → main.js) */
    message(slotNo, msg, now = performance.now()) {
      const p = r?.players.find(x => x.slot === slotNo);
      if (!p) return;
      if (msg.t === 'useItem') useItem(p, msg, now);
      else if (msg.t === 'saved') { if (!msg.sessionId || msg.sessionId === r.save.id) p.saved = true; }   // 폰이 결과를 받아 저장(시도)함 → 그만 보냄
      else if (msg.t === 'spectate') {
        const id = Number.isInteger(msg.id) ? msg.id : 0;
        if (id && id <= p.lastSpecId) return;   // 다시 온 같은 탭
        if (id) p.lastSpecId = id;
        if (isLive(p) || r.phase === 'finished') return;
        p.watch = nextFlying(p, p.spectating ? p.watch : null);
        p.spectating = true;
        p.lastPhase = null;
      }
    },

    /** 폰에서 "나가기": 아직 날고 있으면 그 자리에서 멈추고 게임 오버(나감). 이미 도착했으면 기록은 그대로 */
    playerLeft(slotNo, now = performance.now()) {
      const p = r?.players.find(x => x.slot === slotNo);
      if (!p || p.left) return;
      p.left = true;
      if (isLive(p)) endPlayer(p, 'left', '레이스에서 나갔어요', now);
    },

    /** 레이스 그만 (로비로). 화면을 싱글로 되돌림 */
    stop() {
      if (!r) return;
      r = null;
      hud.clear();
      setRunwayLanes(1);
      view.setSingle();
    },
  };
}
