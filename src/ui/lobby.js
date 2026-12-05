// PC 로비 화면 (멀티 명세 4장): 방 QR 하나 + P1~P4 자리 칸. 칸마다 자리 색 테두리, 닉네임, 비행기 회전 미리보기, 준비 표시
// 칸은 한 번만 만들고 내용만 바꿈 (주기적으로 갱신돼도 "비우기" 클릭이 사라지지 않게)
// 미리보기: WebGL 렌더러 하나로 자리마다 그려서 칸의 2D 캔버스에 옮김 (렌더러를 4개 만들지 않음)
import * as THREE from 'three';
import { buildPlane, modelName, colorName } from '../game/planeModels.js';
import gameplay from '../../config/gameplay.json';

const M = gameplay.multi;
const PREVIEW_W = 240, PREVIEW_H = 140;
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createLobby({ room, qrDataUrl, onBack }) {
  const $ = id => document.getElementById(id);
  const el = $('lobby');
  let visible = false, lastQrCode = null;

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
    const next = $('lobbyNextBtn');
    next.disabled = true;   // 코스 선택·출발은 다음 단계(M2)에서 연결
    next.textContent = room.allReady ? '코스 선택 → (M2에서 열려요)' : '코스 선택 →';
  }

  room.onChange = render;
  $('lobbyBackBtn').onclick = onBack;
  setInterval(render, 300);   // 끊김 표시는 시간이 지나면서 바뀌므로 주기적으로도

  return {
    show() {
      if (!renderer) initPreview();
      visible = true;
      el.classList.remove('hidden');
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
