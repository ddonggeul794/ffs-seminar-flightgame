// 비행기 디자인 탭 (명세 11장): 기체 + 색상 고르기, 돌아가는 3D 미리보기
// 버튼은 한 번만 만들고 선택 표시만 바꿈 (메뉴가 0.2초마다 갱신돼도 클릭이 사라지지 않게)
import * as THREE from 'three';
import { PLANE_MODELS, PLANE_COLORS, buildPlane } from '../game/planeModels.js';
import { getDesign, setDesign } from '../supabase/design.js';
import { account } from '../supabase/account.js';
import { supabase } from '../supabase/client.js';

const PREVIEW_W = 340, PREVIEW_H = 220;   // 미리보기 크기 [px]

export function createDesignTab({ onChange }) {
  const $ = id => document.getElementById(id);
  const canvas = $('designPreview');
  let renderer = null, scene, camera, current = null, shownKey = '';
  let visible = false, angle = 0, last = 0;

  function initPreview() {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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

  function showPlane(d) {
    const key = d.model + d.color;
    if (key === shownKey) return;
    shownKey = key;
    if (current) { scene.remove(current.group); current.dispose(); }
    current = buildPlane(d.model, d.color);
    scene.add(current.group);
  }

  function loop(now) {
    if (!visible) return;
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    angle += dt * 0.6;   // 천천히 돌림 [rad/s]
    current.group.rotation.set(0, angle, Math.sin(angle * 1.3) * 0.15);
    for (const s of current.spinners) s.rotation.z += dt * 25;
    renderer.render(scene, camera);
    requestAnimationFrame(loop);
  }

  // 기체·색 버튼 (한 번만 만듦)
  const modelBtns = PLANE_MODELS.map(m => {
    const b = document.createElement('button');
    b.textContent = m.name;
    b.onclick = () => choose({ model: m.id });
    $('modelList').appendChild(b);
    return [m.id, b];
  });
  const colorBtns = PLANE_COLORS.map(c => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = c.id;
    b.title = c.name;
    b.onclick = () => choose({ color: c.id });
    $('colorList').appendChild(b);
    return [c.id, b];
  });

  let saveSeq = 0;
  async function choose(part) {
    const d = { ...getDesign(), ...part };
    const my = ++saveSeq;
    const msg = $('designMsg');
    msg.className = 'status';
    msg.textContent = '저장 중...';
    try {
      await setDesign(d.model, d.color);
      if (my === saveSeq) msg.textContent = '✔ 저장됐어요 — 이 비행기로 날아요';
    } catch (e) {
      if (my === saveSeq) { msg.className = 'status bad'; msg.textContent = e.message; }
    }
    refresh();
    onChange(getDesign());
  }

  function refresh() {
    const d = getDesign();
    for (const [id, b] of modelBtns) b.classList.toggle('active', id === d.model);
    for (const [id, b] of colorBtns) b.classList.toggle('active', id === d.color);
    const where = !supabase ? '오프라인 모드라 이 브라우저에만 저장돼요.'
      : account.isGuest ? '게스트는 이 브라우저에만 저장돼요. 로그인하면 계정에 저장되고 순위에도 보여요.'
      : '계정에 저장되고, 착륙 기록과 순위표에 이 비행기가 함께 남아요.';
    if ($('designWhere').textContent !== where) $('designWhere').textContent = where;
    if (renderer) showPlane(d);
  }

  return {
    show() {
      if (!renderer) initPreview();
      $('designMsg').textContent = '';
      refresh();
      if (!visible) { visible = true; last = performance.now(); requestAnimationFrame(loop); }
    },
    hide() { visible = false; },
    refresh,
  };
}
