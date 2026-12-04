// 3D 장면: 땅, 활주로, 임시 건물·구름, 비행기, 카메라 (기존 시뮬레이션에서 옮김)
import * as THREE from 'three';
import gameplay from '../../config/gameplay.json';
import { activeAirports, airportById, compassToHeading } from './world.js';
import { getWorldBuildings } from './city.js';

const C = gameplay.camera;
const W = gameplay.world;
const GROUND_SIZE_M = 20000, GRID_CELL_M = 100;

export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5e0);
  scene.fog = new THREE.Fog(0x87b5e0, W.fogNearM, W.fogFarM);

  const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.5, W.viewFarM);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x557744, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(200, 400, 100);
  scene.add(sun);

  // 땅 + 격자 (속도감·높이감용). 넓은 판을 비행기 주변으로 옮겨 다니며 씀 (격자 한 칸 단위로 옮겨 선이 미끄러지지 않게)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GROUND_SIZE_M, GROUND_SIZE_M), new THREE.MeshLambertMaterial({ color: 0x6aa84f }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(GROUND_SIZE_M, GROUND_SIZE_M / GRID_CELL_M, 0x4e8a3a, 0x4e8a3a);
  grid.position.y = 0.05;
  scene.add(grid);

  // 활주로 (서울 + 열린 목적지)
  for (const a of activeAirports()) scene.add(makeRunway(a));

  // 도시 건물 (공항 주변, 시드 기반 결정적 생성). 한 덩어리 메시로 합쳐 그리기 부담을 줄임
  scene.add(makeCityMesh(getWorldBuildings().buildings));

  // 구름 (장식, 충돌 없음)
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 120; i++) {
    const c = new THREE.Mesh(new THREE.SphereGeometry(15 + rand() * 25, 10, 8), cloudMat);
    c.scale.y = 0.4;
    c.position.set((rand() - 0.5) * 8000, 120 + rand() * 150, (rand() - 0.5) * 8000);
    scene.add(c);
  }

  // 목적지 표지 기둥: 안개를 무시해서 멀리서도 보임
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 400, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.45, fog: false, side: THREE.DoubleSide, depthWrite: false }));
  beacon.visible = false;
  scene.add(beacon);

  // 비행기: 단순 도형 조합. 앞 = -Z
  const plane = new THREE.Group();
  const bodyMat = new THREE.MeshLambertMaterial({ color: 0xe63946 });
  const wingMat = new THREE.MeshLambertMaterial({ color: 0xf1faee });
  const add = (geo, mat, setup) => { const m = new THREE.Mesh(geo, mat); setup(m); plane.add(m); return m; };
  add(new THREE.CylinderGeometry(0.6, 0.35, 7, 12), bodyMat, m => { m.rotation.x = Math.PI / 2; });
  add(new THREE.ConeGeometry(0.6, 1.2, 12), bodyMat, m => { m.rotation.x = -Math.PI / 2; m.position.z = -4.1; });
  add(new THREE.BoxGeometry(10, 0.15, 1.6), wingMat, m => m.position.set(0, 0, -0.5));
  add(new THREE.BoxGeometry(3.6, 0.12, 0.9), wingMat, m => m.position.set(0, 0.2, 3.1));
  add(new THREE.BoxGeometry(0.12, 1.5, 1.0), bodyMat, m => m.position.set(0, 0.9, 3.1));
  const prop = add(new THREE.BoxGeometry(2.4, 0.2, 0.08), new THREE.MeshLambertMaterial({ color: 0x333333 }), m => { m.position.z = -4.75; });
  plane.rotation.order = 'YXZ';   // 요 → 피치 → 롤 순서 (비행기 자세 표준 순서)
  scene.add(plane);

  // 그림자 원 (고도 감각용)
  const shadow = new THREE.Mesh(new THREE.CircleGeometry(3, 20),
    new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
  shadow.rotation.x = -Math.PI / 2;
  scene.add(shadow);

  // 카메라: 비행기 진행 방향(요)만 따라감 — 롤까지 따라가면 화면이 같이 기울어 어지러움
  const camGoal = new THREE.Vector3();
  const goal = s => camGoal.set(
    s.pos.x + Math.sin(s.heading) * C.distanceM,
    s.pos.y + C.heightM,
    s.pos.z + Math.cos(s.heading) * C.distanceM);

  // 폭발 효과: 불덩이 + 연기 + 파편. 1초 남짓 커지며 사라짐
  const boom = makeExplosion();
  scene.add(boom.group);

  return {
    explode(pos) { boom.start(pos); },
    clearExplosion() { boom.stop(); },
    snapCamera(s) { camera.position.copy(goal(s)); },
    setDestination(id) {
      const a = id && airportById(id);
      beacon.visible = !!a;
      if (a) beacon.position.set(a.x, 200, a.z);
    },
    render(s, dt, followCamera) {
      const gx = Math.round(s.pos.x / GRID_CELL_M) * GRID_CELL_M, gz = Math.round(s.pos.z / GRID_CELL_M) * GRID_CELL_M;
      ground.position.set(gx, 0, gz);
      grid.position.set(gx, 0.05, gz);
      plane.position.set(s.pos.x, s.pos.y, s.pos.z);
      plane.rotation.set(s.pitch, s.heading, -s.bank);
      prop.rotation.z += s.speed * dt * 2;
      shadow.position.set(s.pos.x, 0.2, s.pos.z);
      boom.update(dt);
      if (followCamera) camera.position.lerp(goal(s), 1 - Math.exp(-C.followPerS * dt)); // 프레임레이트와 무관하게 부드럽게
      camera.lookAt(s.pos.x, s.pos.y + 2, s.pos.z);
      renderer.render(scene, camera);
    },
  };
}

// 활주로 한 개: 아스팔트 + 중앙선 + 양 끝 시작선 줄무늬. 그룹 안에서는 -Z 방향으로 뻗음
function makeRunway(a) {
  const g = new THREE.Group();
  const L = a.runwayLength, Wd = a.runwayWidth;
  const flat = (w, h, color, x, z, y) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ color }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    g.add(m);
  };
  flat(Wd + 8, L + 8, 0xc9c2a8, 0, 0, 0.08);          // 갓길
  flat(Wd, L, 0x444444, 0, 0, 0.1);                  // 아스팔트
  for (let z = -L / 2 + 60; z < L / 2 - 50; z += 30) flat(1, 12, 0xffffff, 0, z, 0.15);  // 중앙선
  for (const end of [-1, 1]) {                       // 시작선 줄무늬
    for (let i = 0; i < 8; i++) {
      const x = (i - 3.5) * (Wd / 9);
      flat(Wd / 18, 25, 0xffffff, x, end * (L / 2 - 20), 0.15);
    }
  }
  g.position.set(a.x, 0, a.z);
  g.rotation.y = compassToHeading(a.runwayHeading);
  return g;
}

// 창문 텍스처: 한 칸 = 창문 1개. 건물 크기에 맞춰 반복시킴
function makeWindowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 32, 32);          // 벽 (꼭짓점 색이 곱해짐)
  g.fillStyle = '#5b6b80'; g.fillRect(7, 6, 18, 18);          // 유리
  g.fillStyle = '#8fa3bd'; g.fillRect(7, 6, 18, 5);           // 유리 윗부분 반사
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const WINDOW_W_M = 4, FLOOR_H_M = 3.5;   // 창문 한 칸 크기 [m]

// 건물 상자들을 하나의 지오메트리로: 옆면 4개 + 지붕. 옆면 UV는 실제 크기 / 창문 크기 → 창문이 늘어나지 않음
function makeCityMesh(buildings) {
  const pos = [], uv = [], col = [], idx = [];
  const color = new THREE.Color();
  const quad = (p, u, c) => {
    const base = pos.length / 3;
    pos.push(...p); uv.push(...u);
    for (let i = 0; i < 4; i++) col.push(c.r, c.g, c.b);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (const b of buildings) {
    color.setHSL(b.color, b.high ? 0.18 : 0.28, b.high ? 0.72 : 0.78);
    const { minX: x0, maxX: x1, minZ: z0, maxZ: z1, h } = b;
    const fu = (x1 - x0) / WINDOW_W_M, su = (z1 - z0) / WINDOW_W_M, v = Math.round(h / FLOOR_H_M);
    // 바깥을 보는 면만 (반시계 방향이 앞면)
    quad([x0, 0, z1, x1, 0, z1, x1, h, z1, x0, h, z1], [0, 0, fu, 0, fu, v, 0, v], color);   // +Z
    quad([x1, 0, z0, x0, 0, z0, x0, h, z0, x1, h, z0], [0, 0, fu, 0, fu, v, 0, v], color);   // -Z
    quad([x1, 0, z1, x1, 0, z0, x1, h, z0, x1, h, z1], [0, 0, su, 0, su, v, 0, v], color);   // +X
    quad([x0, 0, z0, x0, 0, z1, x0, h, z1, x0, h, z0], [0, 0, su, 0, su, v, 0, v], color);   // -X
    const roof = color.clone().multiplyScalar(0.7);
    quad([x0, h, z1, x1, h, z1, x1, h, z0, x0, h, z0], [0.05, 0.05, 0.1, 0.05, 0.1, 0.1, 0.05, 0.1], roof); // 지붕 (창문 없는 벽 부분)
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: makeWindowTexture(), vertexColors: true }));
}

function makeExplosion() {
  const group = new THREE.Group();
  group.visible = false;
  const fire = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12),
    new THREE.MeshBasicMaterial({ color: 0xffa531, transparent: true, depthWrite: false }));
  const smoke = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12),
    new THREE.MeshLambertMaterial({ color: 0x333333, transparent: true, depthWrite: false }));
  group.add(smoke, fire);
  const bits = [];
  const bitGeo = new THREE.BoxGeometry(0.8, 0.8, 0.8), bitMat = new THREE.MeshBasicMaterial({ color: 0xff5a1f });
  for (let i = 0; i < 24; i++) {
    const m = new THREE.Mesh(bitGeo, bitMat);
    group.add(m);
    bits.push({ m, v: new THREE.Vector3() });
  }
  let t = -1;
  return {
    group,
    start(p) {
      t = 0;
      group.visible = true;
      group.position.set(p.x, p.y, p.z);
      for (const b of bits) {
        b.m.position.set(0, 0, 0);
        b.v.set(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize().multiplyScalar(15 + Math.random() * 20);
      }
    },
    stop() { t = -1; group.visible = false; },
    update(dt) {
      if (t < 0) return;
      t += dt;
      const k = Math.min(t / 1.2, 1);
      fire.scale.setScalar(2 + 12 * k);
      fire.material.opacity = 1 - k;
      smoke.scale.setScalar(3 + 18 * Math.min(t / 2.5, 1));
      smoke.material.opacity = 0.7 * (1 - Math.min(t / 3, 1));
      for (const b of bits) {
        b.v.y -= 20 * dt;   // 중력 [m/s²]
        b.m.position.addScaledVector(b.v, dt);
        b.m.rotation.x += dt * 5;
      }
      if (t > 3) this.stop();
    },
  };
}
