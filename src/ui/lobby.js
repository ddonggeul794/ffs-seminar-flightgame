// PC 로비 화면 (멀티 명세 4장): 방 QR 하나 + P1~P4 자리 칸. 칸마다 자리 색 테두리, 닉네임, 비행기 회전 미리보기, 준비 표시
// 칸은 한 번만 만들고 내용만 바꿈 (주기적으로 갱신돼도 "비우기" 클릭이 사라지지 않게)
// 미리보기: WebGL 렌더러 하나로 자리마다 그려서 칸의 2D 캔버스에 옮김 (렌더러를 4개 만들지 않음)
// 화면 두 가지: 자리(slots) → [코스 선택 →] → 코스(course: 프로그램·목적지, 모두 준비면 [출발 ▶]). 코스를 고르는 동안에도 QR로 참가 가능
import * as THREE from 'three';
import { buildPlane, modelName, colorName } from '../game/planeModels.js';
import gameplay from '../../config/gameplay.json';

const M = gameplay.multi;
const PREVIEW_W = 240, PREVIEW_H = 140;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// quiz = { loading(), sets(program) → [{ label, text, title, usable }], defaultSet(program) } (main.js가 구절 목록으로 만듦)
// course.sets = 프로그램마다 고른 회차 (안 골랐으면 기본 회차)
export function createLobby({ room, qrDataUrl, onBack, onSolo, onStart, programs, destinations, course, fmtTime, quiz }) {
  const $ = id => document.getElementById(id);
  const el = $('lobby');
  let visible = false, lastQrCode = null;
  let mode = 'slots';   // slots | course

  // ---- 코스 선택 ----
  const progBtns = Object.entries(programs).map(([id, name]) => {
    const b = document.createElement('button');
    b.textContent = name;
    b.onclick = () => { course.program = id; renderCourse(); };
    $('lcPrograms').appendChild(b);
    return [id, b];
  });
  const destBtns = destinations.map(d => {
    const b = document.createElement('button');
    b.innerHTML = `<b>${esc(d.name)}</b><span class="dim">${esc(d.region)} · ${fmtTime(d.targetTimeSec * 1000, false)}</span>`;
    b.onclick = () => { course.dest = d.id; renderCourse(); };
    $('lcDests').appendChild(b);
    return [d.id, b];
  });
  // 회차 고르기 (싱글 메뉴와 같은 방식): 프로그램마다 기억. 없어졌거나 구절이 모자라게 되면 기본 회차로
  course.sets ??= {};
  const sel = $('lcSetSelect');
  sel.onchange = () => { course.sets[course.program] = sel.value; renderCourse(); };
  let setKey = '';
  /** 지금 프로그램의 고른 회차 (고를 수 있는 게 없으면 null) */
  function currentSet() {
    const sets = quiz.sets(course.program);
    let cur = course.sets[course.program];
    if (!sets.some(s => s.label === cur && s.usable)) cur = course.sets[course.program] = quiz.defaultSet(course.program);
    return cur ?? null;
  }
  function renderCourse() {
    // 구절이 모자란 프로그램은 고를 수 없음 (싱글과 같은 기준). 고른 게 안 되면 되는 것으로
    const ok = id => quiz.sets(id).some(s => s.usable);
    if (!ok(course.program)) course.program = progBtns.map(([id]) => id).find(ok) ?? course.program;
    for (const [id, b] of progBtns) { b.classList.toggle('active', id === course.program); b.disabled = !ok(id); }
    for (const [id, b] of destBtns) b.classList.toggle('active', id === course.dest);
    room.setCourse({ program: course.program, route: course.dest });

    // 목록이 바뀔 때만 option을 다시 만듦 (열려 있는 목록이 닫히지 않게 — 화면은 0.3초마다 갱신됨)
    const sets = quiz.sets(course.program), def = quiz.defaultSet(course.program), cur = currentSet();
    const key = course.program + '|' + def + '|' + sets.map(s => s.label + ':' + s.text).join(',');
    if (key !== setKey) {
      setKey = key;
      sel.innerHTML = sets.map(s => `<option value="${esc(s.label)}"${s.usable ? '' : ' disabled'}>${esc(s.text)}${s.label === def ? ' (기본)' : ''}</option>`).join('')
        || '<option value="">올린 회차가 없어요</option>';
    }
    if (cur && sel.value !== cur) sel.value = cur;
    sel.disabled = !cur;
    const t = quiz.loading() ? '구절을 불러오는 중...' : !cur ? '출제할 구절이 모자라요' : '';
    if ($('lcSet').textContent !== t) $('lcSet').textContent = t;
  }
  function setMode(m) {
    mode = m;
    $('lobbySlots').classList.toggle('hidden', m !== 'slots');
    $('lobbyCourse').classList.toggle('hidden', m !== 'course');
    room.setPhase(m === 'course' ? 'course' : 'lobby');   // 폰: "PC에서 코스를 고르는 중"
    renderCourse();
    render();
  }

  // ---- 자리 칸 4개 ----
  const cards = room.slots.map(s => {
    const card = document.createElement('div');
    card.className = 'slotCard';
    card.style.setProperty('--slot', s.color);
    card.innerHTML = `
      <div class="slotTag">P${s.slot}</div>
      <canvas width="${PREVIEW_W}" height="${PREVIEW_H}"></canvas>
      <div class="slotNick"></div>
      <div class="slotPlane dim"></div>
      <div class="slotState"></div>
      <button class="link slotKick">자리 비우기</button>`;
    card.querySelector('.slotKick').onclick = () => room.kick(s.slot);
    $('lobbySlots').appendChild(card);
    return { card, ctx: card.querySelector('canvas').getContext('2d'), key: '', mesh: null, meshKey: '' };
  });

  // ---- 미리보기 렌더러 (하나) ----
  let renderer = null, scene, camera, angle = 0, last = 0;
  function initPreview() {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(1);
    renderer.setSize(PREVIEW_W, PREVIEW_H);
    scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.3);
    sun.position.set(5, 10, 4);
    scene.add(sun);
    camera = new THREE.PerspectiveCamera(35, PREVIEW_W / PREVIEW_H, 0.5, 100);
    camera.position.set(0, 6, 17);
    camera.lookAt(0, 0, 0);
  }

  function drawPreviews(dt) {
    angle += dt * 0.6;
    room.slots.forEach((s, i) => {
      const c = cards[i];
      c.ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
      if (!s.userId) { if (c.mesh) { c.mesh.dispose(); c.mesh = null; c.meshKey = ''; } return; }
      const key = s.plane.model + s.plane.color;
      if (key !== c.meshKey) {
        c.mesh?.dispose();
        c.mesh = buildPlane(s.plane.model, s.plane.color);
        c.meshKey = key;
      }
      const g = c.mesh.group;
      scene.add(g);
      g.rotation.set(0, angle + i * 0.8, Math.sin(angle * 1.3) * 0.15);
      for (const sp of c.mesh.spinners) sp.rotation.z += dt * 25;
      renderer.render(scene, camera);
      scene.remove(g);
      c.ctx.drawImage(renderer.domElement, 0, 0);
    });
  }

  function loop(now) {
    if (!visible) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    drawPreviews(dt);
    requestAnimationFrame(loop);
  }

  // ---- 글자·상태 ----
  function render() {
    if (!visible) return;
    if (room.ready && room.code !== lastQrCode) {
      lastQrCode = room.code;
      $('lobbyQr').src = qrDataUrl(room.controllerUrl());
    }
    $('lobbyCode').textContent = room.ready ? room.code : '-----';
    $('lobbyUrl').textContent = new URL('controller.html', location.href).href.split('?')[0];
    const st = $('lobbyStatus');
    st.textContent = room.error || (room.ready ? '폰 참가를 기다리는 중...' : '방 여는 중...');
    st.className = 'status' + (room.error ? ' bad' : '');

    room.slots.forEach((s, i) => {
      const online = room.isOnline(s);
      const state = !s.userId ? 'empty' : !online ? 'offline' : s.ready ? 'ready' : 'picking';
      const key = [state, s.nickname, s.plane.model, s.plane.color].join('|');
      const c = cards[i];
      if (key === c.key) return;
      c.key = key;
      c.card.dataset.state = state;
      c.card.querySelector('.slotNick').innerHTML = s.userId ? esc(s.nickname) : `<span class="dim">빈 자리 · ${s.colorName}</span>`;
      c.card.querySelector('.slotPlane').textContent = s.userId ? `${modelName(s.plane.model)} · ${colorName(s.plane.color)}` : '';
      c.card.querySelector('.slotState').textContent = {
        empty: 'QR을 찍으면 여기에 앉아요', picking: '비행기 고르는 중...', ready: '✔ 준비 완료', offline: '📵 연결 끊김 — 다시 접속하면 이 자리로',
      }[state];
      c.card.querySelector('.slotKick').style.display = state === 'offline' ? '' : 'none';
    });

    const ps = room.players, readyN = ps.filter(s => s.ready && room.isOnline(s)).length;
    $('lobbySummary').textContent = !ps.length ? `폰 ${M.minPlayers}~${M.maxPlayers}대가 들어오면 시작할 수 있어요`
      : `참가 ${ps.length}명 · 준비 ${readyN}명` + (ps.length < M.minPlayers ? ` — ${M.minPlayers}명 이상 필요해요` : room.allReady ? ' — 모두 준비됐어요!' : ' — 모두 준비되기를 기다려요');
    const enough = ps.length >= M.minPlayers;
    const next = $('lobbyNextBtn'), back = $('lobbyBackBtn');
    if (mode === 'slots') {
      next.disabled = !enough;
      next.textContent = '코스 선택 →';
      back.textContent = '← 처음 화면';
    } else {
      next.disabled = !room.allReady;
      next.textContent = room.allReady ? '출발 ▶' : '출발 ▶ (모두 준비되면)';
      back.textContent = '← 자리로';
      renderCourse();   // 구절을 늦게 읽어 와도 반영
      $('lcPlayers').innerHTML = ps.map(s => `<span class="chip" style="--c:${s.color}">P${s.slot} ${esc(s.nickname)} ${!room.isOnline(s) ? '📵' : s.ready ? '✔' : '…'}</span>`).join('');
    }
    $('lobbySoloBtn').style.display = ps.length === 1 ? '' : 'none';   // 1명만 남으면 (명세 5.4)
  }

  room.onChange = render;
  $('lobbyBackBtn').onclick = () => mode === 'course' ? setMode('slots') : onBack();
  $('lobbyNextBtn').onclick = () => {
    if (mode === 'slots') { if (room.players.length >= M.minPlayers) setMode('course'); return; }
    const verseSet = currentSet();
    if (room.allReady && course.dest && verseSet) onStart({ program: course.program, destId: course.dest, verseSet });
  };
  $('lobbySoloBtn').onclick = onSolo;
  setInterval(render, 300);   // 끊김 표시는 시간이 지나면서 바뀌므로 주기적으로도

  return {
    /** to = 'slots'(자리) | 'course'(코스 고르기 — 레이스 뒤 "한 판 더") */
    show(to = 'slots') {
      if (!renderer) initPreview();
      visible = true;
      el.classList.remove('hidden');
      setMode(to === 'course' && room.players.length >= M.minPlayers ? 'course' : 'slots');
      lastQrCode = null;
      for (const c of cards) c.key = '';
      render();
      last = performance.now();
      requestAnimationFrame(loop);
    },
    hide() {
      visible = false;
      el.classList.add('hidden');
    },
    isOpen: () => visible,
  };
}
