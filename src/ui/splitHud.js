// 멀티 화면 분할 HUD (멀티 명세 8장): 칸 배치 + 칸마다 싱글 HUD의 축소판 + 가운데 순위 배지·카운트다운·결과 화면
//   2명: 좌·우 / 3명: 좌·중·우 / 4명: 상좌·상우·하좌·하우
//   칸: 자리 색 테두리·이름표, 흐르는 시간(+제한 시간 임박), 속도·고도·남은 거리, 효과(부스터·감속)·가진 아이템,
//       작은 레이더(내 번호 활주로 + 다른 사람 점), 맞음/씀 알림, 상태 덮개(퀴즈 중·재개·게임 오버·도착·연결 끊김), 관전 표시
// 3D는 scene.renderSplit이 같은 칸(rects)에 그림. 이 파일은 그 위의 글자만
import { createRadar } from './radar.js';
import { airportById, laneAirport } from '../game/world.js';
import { rawElapsedMs } from '../game/run.js';
import { getWorldBuildings } from '../game/city.js';
import { ITEMS } from '../game/items.js';
import { ringsWithin } from '../game/rings.js';
import gameplay from '../../config/gameplay.json';

const MU = gameplay.multi;
const F = gameplay.flight;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** 칸 배치 [CSS px, 왼쪽 위 기준] */
export function splitRects(n, W = innerWidth, H = innerHeight) {
  const hw = Math.floor(W / 2), hh = Math.floor(H / 2);
  if (n === 2) return [{ x: 0, y: 0, w: hw, h: H }, { x: hw, y: 0, w: W - hw, h: H }];
  if (n === 3) {
    const t = Math.floor(W / 3);
    return [{ x: 0, y: 0, w: t, h: H }, { x: t, y: 0, w: t, h: H }, { x: 2 * t, y: 0, w: W - 2 * t, h: H }];
  }
  if (n === 4) return [{ x: 0, y: 0, w: hw, h: hh }, { x: hw, y: 0, w: W - hw, h: hh }, { x: 0, y: hh, w: hw, h: H - hh }, { x: hw, y: hh, w: W - hw, h: H - hh }];
  return [{ x: 0, y: 0, w: W, h: H }];
}

export function createSplitHud({ root, fmtTime, onLobby, onAgain, onExit }) {
  let cells = [], n = 0, frameNo = 0, quitArmedUntil = 0;
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const setHtml = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };

  // 공용: 순위 배지, 카운트다운, 결과 화면, 그만하기
  root.innerHTML = `
    <div class="shRank"></div>
    <div class="shCount"></div>
    <div class="shEnd hidden"><h2>🏁 레이스 결과</h2>
      <div class="shSave"></div>
      <table class="shEndTable"><thead><tr><th>순위</th><th>이름</th><th>기록</th><th>퀴즈</th><th>결과</th></tr></thead><tbody></tbody></table>
      <div class="shEndBtns">
        <button class="btn go shAgainBtn">한 판 더</button>
        <button class="btn secondary shLobbyBtn">로비로</button>
        <button class="btn secondary shExitBtn">나가기</button>
      </div></div>
    <button class="shQuit">그만하기</button>`;
  const rankEl = root.querySelector('.shRank'), countEl = root.querySelector('.shCount');
  const endEl = root.querySelector('.shEnd'), quitBtn = root.querySelector('.shQuit');
  root.querySelector('.shAgainBtn').onclick = () => onAgain();
  root.querySelector('.shLobbyBtn').onclick = () => onLobby();
  root.querySelector('.shExitBtn').onclick = () => onExit();
  quitBtn.onclick = () => {
    if (performance.now() < quitArmedUntil) { quitArmedUntil = 0; onLobby(); return; }
    quitArmedUntil = performance.now() + 3000;   // 실수로 누르지 않게 한 번 더
  };

  function layout() {
    splitRects(n).forEach((r, i) => Object.assign(cells[i].el.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' }));
    root.dataset.n = n;
  }
  addEventListener('resize', () => { if (n) layout(); });

  return {
    rects: () => splitRects(n),

    build(players) {
      this.clear();
      n = players.length;
      root.classList.remove('hidden');
      document.body.classList.add('racing');
      cells = players.map(p => {
        const el = document.createElement('div');
        el.className = 'shCell';
        el.style.setProperty('--slot', p.color);
        el.innerHTML = `
          <div class="shTag">P${p.slot} ${esc(p.nickname)}</div>
          <div class="shTime">0:00.00</div>
          <div class="shLimit"></div>
          <div class="shFx"></div>
          <div class="shStats"></div>
          <div class="shMsg"></div>
          <div class="shBanner"></div>
          <div class="shWatch"></div>
          <div class="shOver"></div>
          <canvas class="shRadar"></canvas>`;
        root.appendChild(el);
        const q = s => el.querySelector(s);
        return { el, time: q('.shTime'), limit: q('.shLimit'), fx: q('.shFx'), stats: q('.shStats'), msg: q('.shMsg'),
          banner: q('.shBanner'), watch: q('.shWatch'), over: q('.shOver'),
          radar: createRadar(q('.shRadar'), { sizePx: MU.radarSizePx, rangeM: MU.radarRangeM }) };
      });
      layout();
      endEl.classList.add('hidden');
      quitArmedUntil = 0;
    },

    clear() {
      for (const c of cells) c.el.remove();
      cells = []; n = 0;
      root.classList.add('hidden');
      document.body.classList.remove('racing');
    },

    /** race = race.js 상태, standings = [{ p, place, timeMs }] (순위순. 끝난 뒤엔 최종 결과) */
    draw(race, standings, now) {
      const dest = airportById(race.destId);
      const drawRadar = frameNo++ % 2 === 0;
      const placeOf = new Map(standings.map(s => [s.p, s.place]));
      const limitLeft = race.limitMs - (now - race.goAt);
      race.players.forEach((p, i) => {
        const c = cells[i], { run, flight, fx } = p, quiz = p.quiz.active;
        const live = ['ready', 'flying', 'rollout'].includes(run.phase);
        const myRunway = laneAirport(dest, p.slot);
        const dist = Math.hypot(myRunway.x - flight.pos.x, myRunway.z - flight.pos.z);
        const sf = (p.watch ?? p).flight, sr = laneAirport(dest, (p.watch ?? p).slot);   // 속도·고도·거리 줄: 관전 중이면 그 사람 것
        set(c.time, fmtTime(rawElapsedMs(run, now)));   // 멀티 기록 = 실제 비행 시간 (퀴즈로 더하거나 빼지 않음, 명세 7.1)
        set(c.limit, live && race.phase === 'racing' && limitLeft < MU.timeLimitWarnS * 1000 ? `⏰ 제한 시간 ${fmtTime(limitLeft, false)}` : '');
        set(c.stats, `${(sf.speed * 3.6).toFixed(0)} km/h · 고도 ${(sf.pos.y - F.planeGroundYM).toFixed(0)} m · ${dest.name} ${(Math.hypot(sr.x - sf.pos.x, sr.z - sf.pos.z) / 1000).toFixed(1)} km`);

        // 효과·아이템 한 줄씩
        const fxs = [];
        if (live) {
          if (fx.qboost > 0) fxs.push(`<span class="b">🚀 +${Math.round(MU.quizBoostBonus * 100)}% ${Math.ceil(fx.qboost)}초</span>`);
          if (fx.iboost > 0) fxs.push(`<span class="b">😇 +${Math.round(MU.itemBoostBonus * 100)}% ${Math.ceil(fx.iboost)}초</span>`);
          if (fx.slow > 0) fxs.push(`<span class="s">🐢 감속 ${Math.ceil(fx.slow)}초</span>`);
        }
        const items = live && p.items.length ? `<span class="items">${p.items.map(id => ITEMS[id].icon).join('')}</span>` : '';
        setHtml(c.fx, fxs.join('') + items);

        // 맞음/씀 알림 (hitBannerMs 동안)
        const bn = p.banner && now < p.banner.until ? p.banner : null;
        set(c.banner, bn ? bn.text : '');
        c.banner.className = 'shBanner' + (bn ? ' show ' + bn.cls : '');

        // 관전: 다른 사람 시점일 때 위에 작게 (덮개 없이 그 사람 화면이 보이게)
        const w = p.watch;
        // 관전 표시: 칸 위쪽 약 30%를 덮는 띠 (원래 그 칸에서 날던 사람이 헷갈리지 않게, 2026-12-06 사용자 요청)
        setHtml(c.watch, w ? `<b class="wTitle">👀 관전 중</b>
          <span class="wWho"><i style="background:${w.color}">P${w.slot}</i> ${esc(w.nickname)}님의 화면이에요</span>
          <small>${esc(p.nickname)}님의 비행은 끝났어요 · 폰을 탭하면 다음 사람</small>` : '');
        c.watch.style.setProperty('--wc', w ? w.color : 'transparent');
        c.el.classList.toggle('watching', !!w);   // 내 시간·효과 줄은 숨김 (띠 아래로 비쳐 헷갈림)

        // 상태 덮개: 게임 오버 / 도착 / 퀴즈 / 연결 끊김 (관전 중엔 덮개 없음)
        const lost = race.phase !== 'finished' && live && !p.input.ready;
        let over = '', cls = '';
        if (w) { over = ''; }
        else if (run.phase === 'gameover') {
          const head = p.outcome === 'timeout' ? '⏰ 시간 초과' : p.outcome === 'left' ? '🚪 나감' : '💥 게임 오버';
          over = `<b>${head}</b><small>${p.outcome === 'timeout' ? '' : esc(run.reason)}</small>${p.spectating ? '<small>관전할 사람이 없어요</small>' : ''}`;
          cls = 'bad';
        } else if (run.phase === 'landed') {
          over = `<b>🛬 도착!</b><big>${fmtTime(rawElapsedMs(run, now))}</big><small>${placeOf.get(p) ? `지금 ${placeOf.get(p)}위` : ''}</small>`;
          cls = 'good';
        } else if (quiz) {
          if (quiz.stage === 'question') over = '<b>📖 퀴즈 중</b><small>폰에서 답을 고르세요 · 시간은 계속 흘러요</small>';
          else if (quiz.stage === 'result') over = quiz.correct ? `<b>⭕ 정답!</b><small>🎁 ${ITEMS[quiz.item]?.icon ?? ''} ${ITEMS[quiz.item]?.name ?? ''} 획득</small>` : '<b>❌ 오답</b>';
          else over = quiz.correct ? '<b class="boostOn">🚀 부스트 온!</b>' : `<b class="slowOn">🐢 ${MU.wrongSlowS}초 감속</b>`;
          cls = 'quiz';
        } else if (lost) { over = '<b>📵 연결 끊김</b><small>조종 중립 — 폰을 다시 접속하세요</small>'; cls = 'bad'; }
        setHtml(c.over, over);
        c.over.className = 'shOver' + (over ? ' show ' + cls : '');
        c.el.classList.toggle('iced', live && fx.ice > 0 && !w);

        // 짧은 안내
        let msg = '';
        if (race.phase === 'racing' && !over && !w && live) {
          if (fx.ice > 0) msg = `🥶 얼었어요! ${Math.ceil(fx.ice)}`;
          else if (fx.turn) msg = '😈 빙그르르...';
          else if (run.phase === 'ready') msg = '스로틀을 올리면 출발!';
          else if (run.phase === 'rollout') msg = flight.speed > 0 && p.input.throttle > 0 ? '스로틀을 0으로 내려 완전히 멈추세요' : '';
          else if (flight.onGround && flight.speed < F.takeoffSpeedMps) msg = '스로틀을 더 올려 이륙하세요';
          else if (!flight.onGround && flight.speed < F.takeoffSpeedMps + F.stallWarnMarginMps) msg = 'STALL ⚠ 속도를 올리세요';
          else if (dist < gameplay.guide.landingHintM) msg = `${p.slot}번 활주로(내 색)에 천천히 내려앉으세요`;
        }
        set(c.msg, msg);
        c.msg.classList.toggle('warn', msg.startsWith('STALL'));
        c.msg.classList.toggle('ice', fx.ice > 0);

        if (drawRadar) {
          const t = w ?? p, tf = t.flight;   // 관전 중이면 그 사람 기준
          const R = MU.radarRangeM, x = tf.pos.x, z = tf.pos.z;
          const others = race.players.filter(o => o !== t).map(o => ({ x: o.flight.pos.x, z: o.flight.pos.z, color: o.color }));
          c.radar.draw(tf, laneAirport(dest, t.slot), getWorldBuildings().within(x, z, R), ringsWithin(x, z, R), t.run.collected, others);
        }
      });

      // 순위 배지 (2명: 가운데 경계, 3명: 위 가운데, 4명: 가운데 교차점)
      const finished = race.phase === 'finished';
      setHtml(rankEl, race.phase === 'countdown' || finished ? '' : standings.map(s =>
        `<span style="--c:${s.p.color}"><i>${s.place}</i>P${s.p.slot}${s.p.run.phase === 'gameover' ? ' 💥' : s.p.run.phase === 'landed' ? ' 🏁' : s.p.quiz.active ? ' 📖' : ''}</span>`).join(''));

      // 출발 카운트다운 3·2·1 → 출발! (출발 뒤 1초 동안)
      const left = Math.ceil((race.goAt - now) / 1000);
      const count = race.phase === 'countdown' ? String(left) : now - race.goAt < 1000 ? '출발!' : '';
      set(countEl, count);
      countEl.classList.toggle('show', !!count);

      // 결과 화면: 순위(도착한 사람만), 닉네임, 기록, 퀴즈 맞힘/전체, 결과
      endEl.classList.toggle('hidden', !finished);
      if (finished) {
        const outcome = p => p.outcome === 'timeout' ? '⏰ 시간 초과' : p.outcome === 'left' ? '🚪 나감' : p.run.phase === 'landed' ? '🛬 도착' : '💥 ' + esc(p.run.reason || '게임 오버');
        setHtml(root.querySelector('.shEndTable tbody'), standings.map(s => `<tr style="--c:${s.p.color}">
          <td class="no">${s.place ?? '-'}</td>
          <td class="who">P${s.p.slot} ${esc(s.p.nickname)}</td>
          <td class="rec">${s.timeMs != null ? fmtTime(s.timeMs) : '--'}</td>
          <td>${s.p.run.quizCorrect}/${s.p.run.quizTotal}</td>
          <td class="out">${outcome(s.p)}</td></tr>`).join(''));
      }
      if (finished) {
        const sv = race.save ?? {}, el = root.querySelector('.shSave');
        const t = sv.state === 'saving' ? '방 결과 저장 중...' : sv.id ? '✔ 방 결과 저장됨 · 도착한 사람의 기록은 각자 폰에 저장돼요'
          : sv.offline ? '오프라인 모드 — 기록을 저장하지 않아요' : sv.error ? `⚠ 방 결과 저장 실패: ${sv.error}` : '';
        set(el, t);
        el.classList.toggle('bad', !!sv.error);
      }
      quitBtn.style.display = finished ? 'none' : '';
      set(quitBtn, now < quitArmedUntil ? '한 번 더 누르면 로비로' : '그만하기');
    },
  };
}
