// 멀티 레이스 (멀티 명세 6장, M2): 출발 카운트다운 → 각자 비행 → 모두 착륙·게임 오버면 끝
// 플레이어 = 로비 자리(MultiRoom slot). 입력·메시지는 그 자리의 SlotInput (재접속해도 같은 객체라 이어서 조종)
// 물리는 싱글과 같은 고정 간격 (프레임이 떨어져도 기록이 같음). 화면은 칸마다 (scene.renderSplit + splitHud)
// M2 범위: 고리는 사람마다 따로 사라지기만 하고 퀴즈·아이템·결과 화면·관전·제한 시간은 M3
import { createPlayer, syncPose } from './player.js';
import { createFixedStep, capturePose, lerpPose } from './loop.js';
import { startRun, stepRun, rawElapsedMs } from './run.js';
import { setRunwayLanes, airportById, laneAirport } from './world.js';
import gameplay from '../../config/gameplay.json';

const MU = gameplay.multi;

export function createRace({ view, hud, sfx }) {
  let r = null;   // 진행 중인 레이스

  // 칸 순위: 도착한 사람(기록순) → 날고 있는 사람(남은 거리순) → 게임 오버
  function standings(now) {
    const dest = airportById(r.destId);
    const key = p => {
      const ph = p.run.phase;
      if (ph === 'landed') return [0, rawElapsedMs(p.run, now)];
      if (ph === 'gameover') return [2, 0];
      return [1, Math.hypot(laneAirport(dest, p.slot).x - p.flight.pos.x, laneAirport(dest, p.slot).z - p.flight.pos.z)];
    };
    return [...r.players].sort((a, b) => { const ka = key(a), kb = key(b); return ka[0] - kb[0] || ka[1] - kb[1]; })
      .map((p, i) => ({ p, place: i + 1, timeMs: p.run.phase === 'landed' ? rawElapsedMs(p.run, now) : null }));
  }

  function step(p, i, h, now) {
    capturePose(p.flight, p.prevPose);
    if (r.phase !== 'racing') return;
    const wasAir = !p.flight.onGround;
    const ev = stepRun(p.run, p.flight, p.input, h, now);
    if (wasAir && p.flight.onGround && ev !== 'crash') sfx.touchdown();
    if (ev === 'crash') {
      view.explode(p.run.crashPos, i);
      sfx.crash();
      p.input.notify({ t: 'vibrate', pattern: [300, 100, 300] });
    } else if (ev === 'landed') {
      sfx.landed();
      p.input.notify({ t: 'vibrate', pattern: [80, 60, 80] });
    } else if (ev === 'ring') {
      sfx.ring();
      view.ringBurst(p.run.lastRing);   // M2: 퀴즈 없이 고리만 통과 (퀴즈는 M3)
    }
  }

  // 폰에 단계 알림 (바뀌면 바로, 아니면 1초마다 — 메시지가 빠질 수 있음)
  //   countdown(n = 남은 숫자, 0 = 출발!) → flying → result(도착) | gameover
  function sendPhase(p, now) {
    let phase, n;
    if (r.phase === 'countdown') { phase = 'countdown'; n = Math.max(0, Math.ceil((r.goAt - now) / 1000)); }
    else phase = p.run.phase === 'landed' ? 'result' : p.run.phase === 'gameover' ? 'gameover' : 'flying';
    const key = phase + (n ?? '');
    if (key === p.lastPhase && now - p.lastPhaseSent < MU.resendMs) return;
    p.lastPhase = key;
    p.lastPhaseSent = now;
    p.link.send(n != null ? { t: 'state', phase, n } : { t: 'state', phase });
  }

  return {
    get active() { return !!r; },
    get state() { return r; },

    /**
     * seats = 출발 순간 로비에 앉은 자리들 (MultiRoom slot: slot·nickname·color·plane·input). 칸 순서 = 자리 순서
     * 자리 번호 = 서울·목적지 활주로 번호
     */
    start({ seats, destId, program, now = performance.now() }) {
      const players = seats.map(s => {
        const p = createPlayer({ slot: s.slot, input: s.input, link: s.input });
        p.seat = s;
        p.nickname = s.nickname;
        p.color = s.color;
        return p;
      });
      setRunwayLanes(MU.maxPlayers);
      const laneColors = Array.from({ length: MU.maxPlayers }, (_, i) => seats.find(s => s.slot === i + 1)?.color ?? null);
      view.setMulti(players.map(p => ({ lane: p.slot, model: p.seat.plane.model, color: p.seat.plane.color, nickname: p.nickname, slotColor: p.color })), laneColors);
      view.setDestination(destId);
      view.clearExplosion();
      players.forEach((p, i) => {
        startRun(p.run, p.flight, destId, program, p.slot);
        syncPose(p);
        p.input.resetThrottle();   // 폰 슬라이더를 0으로 (0을 확인하기 전엔 스로틀 0으로 봄)
        view.snapCamera(p.flight, i);
      });
      r = {
        players, destId, program,
        phase: 'countdown',                       // countdown → racing → finished
        goAt: now + MU.countdownS * 1000,         // 출발 신호 시각
        allDoneAt: 0, lastCount: null,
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
        if (now >= r.goAt) r.phase = 'racing';
      }
      const alpha = r.sim.advance(r.phase === 'racing' ? frameS : 0, h => r.players.forEach((p, i) => step(p, i, h, now)));

      if (r.phase === 'racing' && r.players.every(p => p.run.phase === 'landed' || p.run.phase === 'gameover')) {
        if (!r.allDoneAt) r.allDoneAt = now;
        if (now - r.allDoneAt > MU.endDelayMs) r.phase = 'finished';
      }
      for (const p of r.players) sendPhase(p, now);

      const rects = hud.rects();
      view.renderSplit(r.players.map((p, i) => ({
        pose: lerpPose(p.prevPose, p.flight, alpha, p.pose), rect: rects[i], collected: p.run.collected,
      })), dt);
      hud.draw(r, standings(now), now);
    },

    /** 폰에서 "나가기": 아직 날고 있으면 그 자리에서 멈추고 게임 오버(나감). 이미 도착했으면 기록은 그대로 */
    playerLeft(slotNo, now = performance.now()) {
      const p = r?.players.find(x => x.slot === slotNo);
      if (!p || p.left) return;
      p.left = true;
      if (!['ready', 'flying', 'rollout'].includes(p.run.phase)) return;
      Object.assign(p.run, { phase: 'gameover', reason: '레이스에서 나갔어요', endAt: now, crashPos: { ...p.flight.pos } });
      p.flight.frozen = true;
      p.flight.speed = 0;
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
