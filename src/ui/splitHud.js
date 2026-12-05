// 멀티 화면 분할 HUD (멀티 명세 8장): 칸 배치 + 칸마다 싱글 HUD의 축소판 + 가운데 순위 배지·카운트다운·끝 화면
//   2명: 좌·우 / 3명: 좌·중·우 / 4명: 상좌·상우·하좌·하우
//   칸: 자리 색 테두리·이름표, 흐르는 시간, 속도·고도·남은 거리, 작은 레이더(내 번호 활주로 + 다른 사람 점), 상태 덮개
// 3D는 scene.renderSplit이 같은 칸(rects)에 그림. 이 파일은 그 위의 글자만
import { createRadar } from './radar.js';
import { airportById, laneAirport } from '../game/world.js';
import { rawElapsedMs } from '../game/run.js';
import { getWorldBuildings } from '../game/city.js';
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

export function createSplitHud({ root, fmtTime, onLobby }) {
  let cells = [], n = 0, frameNo = 0, quitArmedUntil = 0;
  const set = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const setHtml = (el, html) => { if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; } };

  // 공용: 순위 배지, 카운트다운, 끝 화면, 그만하기
  root.innerHTML = `
    <div class="shRank"></div>
    <div class="shCount"></div>
    <div class="shEnd hidden"><h2>🏁 레이스 끝</h2><ol class="shEndList"></ol><button class="btn go shLobbyBtn">로비로</button></div>
    <button class="shQuit">그만하기</button>`;
  const rankEl = root.querySelector('.shRank'), countEl = root.querySelector('.shCount');
  const endEl = root.querySelector('.shEnd'), quitBtn = root.querySelector('.shQuit');
  root.querySelector('.shLobbyBtn').onclick = () => onLobby();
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
          <div class="shStats"></div>
          <div class="shMsg"></div>
          <div class="shOver"></div>
          <canvas class="shRadar"></canvas>`;
        root.appendChild(el);
        const q = s => el.querySelector(s);
        return { el, time: q('.shTime'), stats: q('.shStats'), msg: q('.shMsg'), over: q('.shOver'),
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

    /** race = race.js 상태, standings = [{ p, place, timeMs }] (순위순) */
    draw(race, standings, now) {
      const dest = airportById(race.destId);
      const drawRadar = frameNo++ % 2 === 0;
      const placeOf = new Map(standings.map(s => [s.p, s.place]));
      race.players.forEach((p, i) => {
        const c = cells[i], { run, flight } = p;
        const myRunway = laneAirport(dest, p.slot);
        const dist = Math.hypot(myRunway.x - flight.pos.x, myRunway.z - flight.pos.z);
        set(c.time, fmtTime(rawElapsedMs(run, now)));   // 멀티 기록 = 실제 비행 시간 (퀴즈로 더하거나 빼지 않음, 명세 7.1)
        set(c.stats, `${(flight.speed * 3.6).toFixed(0)} km/h · 고도 ${(flight.pos.y - F.planeGroundYM).toFixed(0)} m · ${dest.name} ${(dist / 1000).toFixed(1)} km`);

        // 상태 덮개: 게임 오버 / 도착 / 연결 끊김
        const lost = race.phase !== 'finished' && !p.input.ready;
        let over = '', cls = '';
        if (run.phase === 'gameover') { over = `<b>💥 게임 오버</b><small>${esc(run.reason)}</small>`; cls = 'bad'; }
        else if (run.phase === 'landed') { over = `<b>🛬 도착!</b><big>${fmtTime(rawElapsedMs(run, now))}</big><small>지금 ${placeOf.get(p)}위</small>`; cls = 'good'; }
        else if (lost) { over = '<b>📵 연결 끊김</b><small>조종 중립 — 폰을 다시 접속하세요</small>'; cls = 'bad'; }
        setHtml(c.over, over);
        c.over.className = 'shOver' + (over ? ' show ' + cls : '');

        // 짧은 안내
        let msg = '';
        if (race.phase === 'racing' && !over) {
          if (run.phase === 'ready') msg = '스로틀을 올리면 출발!';
          else if (run.phase === 'rollout') msg = flight.speed > 0 && p.input.throttle > 0 ? '스로틀을 0으로 내려 완전히 멈추세요' : '';
          else if (flight.onGround && flight.speed < F.takeoffSpeedMps) msg = '스로틀을 더 올려 이륙하세요';
          else if (!flight.onGround && flight.speed < F.takeoffSpeedMps + F.stallWarnMarginMps) msg = 'STALL ⚠ 속도를 올리세요';
          else if (dist < gameplay.guide.landingHintM) msg = `${p.slot}번 활주로(내 색)에 천천히 내려앉으세요`;
        }
        set(c.msg, msg);
        c.msg.classList.toggle('warn', msg.startsWith('STALL'));

        if (drawRadar) {
          const R = MU.radarRangeM, x = flight.pos.x, z = flight.pos.z;
          const others = race.players.filter(o => o !== p).map(o => ({ x: o.flight.pos.x, z: o.flight.pos.z, color: o.color }));
          c.radar.draw(flight, myRunway, getWorldBuildings().within(x, z, R), ringsWithin(x, z, R), run.collected, others);
        }
      });

      // 순위 배지 (2명: 가운데 경계, 3명: 위 가운데, 4명: 가운데 교차점)
      setHtml(rankEl, race.phase === 'countdown' ? '' : standings.map(s =>
        `<span style="--c:${s.p.color}"><i>${s.place}</i>P${s.p.slot}${s.p.run.phase === 'gameover' ? ' 💥' : s.p.run.phase === 'landed' ? ' 🏁' : ''}</span>`).join(''));

      // 출발 카운트다운 3·2·1 → 출발! (출발 뒤 1초 동안)
      const left = Math.ceil((race.goAt - now) / 1000);
      const count = race.phase === 'countdown' ? String(left) : now - race.goAt < 1000 ? '출발!' : '';
      set(countEl, count);
      countEl.classList.toggle('show', !!count);

      // 끝 화면
      const finished = race.phase === 'finished';
      endEl.classList.toggle('hidden', !finished);
      if (finished) {
        setHtml(root.querySelector('.shEndList'), standings.map(s => `<li style="--c:${s.p.color}">
          <span class="who"><span class="no">${s.place}.</span>P${s.p.slot} ${esc(s.p.nickname)}</span>
          <span class="rec">${s.p.run.phase === 'landed' ? fmtTime(rawElapsedMs(s.p.run, now)) : '💥 ' + esc(s.p.run.reason || '게임 오버')}</span></li>`).join(''));
      }
      quitBtn.style.display = finished ? 'none' : '';
      set(quitBtn, now < quitArmedUntil ? '한 번 더 누르면 로비로' : '그만하기');
    },
  };
}
