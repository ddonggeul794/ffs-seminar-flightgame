// 3D 장면: 땅·바다, 활주로, 청크 단위 건물·산·고리, 구름, 비행기, 착륙 유도 게이트, 카메라
// 싱글: 카메라 하나로 화면 전체 (render). 멀티(M2): 렌더러 하나로 칸마다 카메라를 바꿔 여러 번 그림 (renderSplit)
//   플레이어마다 "보는 사람(viewer)" = 카메라 + 비행기 + 그림자 + 땅 판 + 착륙 게이트 + 폭발 + 닉네임표
//   칸을 그릴 때 그 사람 것만 보이게(땅·게이트·지난 고리), 다른 사람 비행기는 반투명으로
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import gameplay from '../../config/gameplay.json';
import { activeAirports, airportById, compassToHeading, approachInfo, approachSign, origin, laneAirport, lanesOf, runwayLanes } from './world.js';
import { getChunk, chunkOf, pruneChunks, pruneChunksAround } from './city.js';
import { landAt } from './terrain.js';
import { hashSeed } from './rng.js';
import { getRings, setRingDestination } from './rings.js';
import { buildPlane, DEFAULT_DESIGN } from './planeModels.js';

const C = gameplay.camera;
const W = gameplay.world;
const G = gameplay.guide;
const RG = gameplay.rings;
const FX = gameplay.effects;
const MU = gameplay.multi;
const GROUND_CELL_M = 100;
const LAND = new THREE.Color(0x6aa84f), SEA = new THREE.Color(0x2f6fa8);

export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5e0);
  scene.fog = new THREE.Fog(0x87b5e0, W.fogNearM, W.fogFarM);

  const camera = new THREE.PerspectiveCamera(FX.fovBaseDeg, innerWidth / innerHeight, 0.5, W.viewFarM);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x557744, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(200, 400, 100);
  scene.add(sun);

  // 땅·바다: 비행기를 따라다니는 넓은 판. 칸(100 m)을 넘어갈 때마다 꼭짓점 색을 지도(landAt)로 다시 칠함
  // 멀티는 플레이어마다 한 장씩 (서로 멀리 떨어져도 각자 칸에서 칠하기를 반복하지 않게)
  const tmpColor = new THREE.Color();
  function makeGround(sizeM) {
    const geo = new THREE.PlaneGeometry(sizeM, sizeM, sizeM / GROUND_CELL_M, sizeM / GROUND_CELL_M);
    geo.rotateX(-Math.PI / 2);
    geo.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 3), 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    scene.add(mesh);
    const g = {
      mesh, key: '',
      /** 비행기 아래로 옮김. 칸이 바뀌어 다시 칠했으면 true */
      follow(x, z) {
        const gx = Math.round(x / GROUND_CELL_M) * GROUND_CELL_M, gz = Math.round(z / GROUND_CELL_M) * GROUND_CELL_M;
        mesh.position.set(gx, 0, gz);
        if (gx + ',' + gz === g.key) return false;
        g.key = gx + ',' + gz;
        const pos = geo.attributes.position, col = geo.attributes.color;
        for (let i = 0; i < pos.count; i++) {
          const px = gx + pos.getX(i), pz = gz + pos.getZ(i);
          // 칸마다 밝기를 조금씩 달리해 속도감·높이감 (세계 좌표 기준이라 움직여도 무늬가 고정)
          const n = (hashSeed(Math.round(px), Math.round(pz)) % 1000) / 1000;
          tmpColor.copy(landAt(px, pz) ? LAND : SEA).multiplyScalar(0.9 + 0.2 * n);
          col.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
        }
        col.needsUpdate = true;
        return true;
      },
      dispose() { scene.remove(mesh); geo.dispose(); mesh.material.dispose(); },
    };
    return g;
  }

  // 활주로 (서울 + 열린 목적지). 멀티는 평행 4개 + 자리 색 띠·번호 (setMulti에서 다시 깜)
  const runways = new THREE.Group();
  scene.add(runways);
  function rebuildRunways(laneColors = []) {
    runways.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    runways.clear();
    const n = runwayLanes();
    for (const a of activeAirports()) {
      lanesOf(a).forEach((l, i) => runways.add(makeRunway(l, n > 1 ? { no: i + 1, color: laneColors[i] ?? null, look: a === origin ? 1 : approachSign(a) } : null)));
    }
  }
  rebuildRunways();

  // 청크: 비행기 주변만 메시를 만들고 멀어지면 해제. 한 프레임에 chunkBuildPerFrame개까지만 만들어 끊김 방지
  // points = 비행기 위치들 (싱글 1개, 멀티 2~4개). 어느 비행기에서도 멀어진 청크만 해제
  const windowTex = makeWindowTexture();
  const buildingMat = new THREE.MeshLambertMaterial({ map: windowTex, vertexColors: true });
  const mountainMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  const chunkMeshes = new Map();
  const radiusChunks = m => Math.ceil(m / W.chunkSizeM);
  const farFromAll = (cx, cz, cs, loadR) => cs.every(([pcx, pcz]) => Math.abs(cx - pcx) > loadR + 1 || Math.abs(cz - pcz) > loadR + 1);
  function updateChunks(points, loadR) {
    const cs = points.map(p => [chunkOf(p.x), chunkOf(p.z)]);
    for (const [key, g] of chunkMeshes) {
      const [cx, cz] = key.split(',').map(Number);
      if (farFromAll(cx, cz, cs, loadR)) {
        scene.remove(g);
        g.traverse(o => o.geometry?.dispose());
        chunkMeshes.delete(key);
      }
    }
    const want = new Map();
    for (const [pcx, pcz] of cs) {
      for (let i = -loadR; i <= loadR; i++) for (let j = -loadR; j <= loadR; j++) {
        const d = i * i + j * j;
        if (d > loadR * loadR) continue;
        const key = (pcx + i) + ',' + (pcz + j);
        if (chunkMeshes.has(key)) continue;
        const w = want.get(key);
        if (!w || d < w[0]) want.set(key, [d, pcx + i, pcz + j, key]);
      }
    }
    const list = [...want.values()].sort((a, b) => a[0] - b[0]);   // 가까운 청크부터 (멀티는 비행기들이 번갈아)
    for (const [, cx, cz, key] of list.slice(0, W.chunkBuildPerFrame)) {
      const g = makeChunkGroup(getChunk(cx, cz), buildingMat, mountainMat);
      scene.add(g);
      chunkMeshes.set(key, g);
    }
  }

  // 고리: 청크마다 0~1개. 안개를 무시해서 멀리서도 보이게 (레이더와 함께 길잡이). 통과한 고리는 숨김 (멀티는 칸마다 그 사람 기준)
  const ringGeo = new THREE.TorusGeometry(RG.radiusM, RG.tubeM, 10, 48);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xff4fd8, fog: false });
  const ringInnerGeo = new THREE.CircleGeometry(RG.radiusM, 32);
  const ringInnerMat = new THREE.MeshBasicMaterial({ color: 0xffa8ef, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false });
  const ringMeshes = new Map();   // "cx,cz" → 그 청크 고리 메시 목록
  function updateRings(points, loadR) {
    const cs = points.map(p => [chunkOf(p.x), chunkOf(p.z)]);
    for (const [key, list] of ringMeshes) {
      const [cx, cz] = key.split(',').map(Number);
      if (farFromAll(cx, cz, cs, loadR)) {
        for (const m of list) scene.remove(m);
        ringMeshes.delete(key);
      }
    }
    for (const [pcx, pcz] of cs) {
      for (let i = -loadR; i <= loadR; i++) for (let j = -loadR; j <= loadR; j++) {
        if (i * i + j * j > loadR * loadR) continue;
        const key = (pcx + i) + ',' + (pcz + j);
        if (ringMeshes.has(key)) continue;
        const list = getRings(pcx + i, pcz + j).map(r => {
          const m = new THREE.Mesh(ringGeo, ringMat);
          m.add(new THREE.Mesh(ringInnerGeo, ringInnerMat));
          m.position.set(r.x, r.y, r.z);
          m.rotation.y = compassToHeading(r.bearing);   // 고리 면이 목적지 쪽을 봄
          m.userData.id = r.id;
          scene.add(m);
          return m;
        });
        ringMeshes.set(key, list);
      }
    }
  }
  function showRings(collected) {
    for (const list of ringMeshes.values()) for (const m of list) m.visible = !collected.has(m.userData.id);
  }
  function clearRings() {
    for (const list of ringMeshes.values()) for (const m of list) scene.remove(m);
    ringMeshes.clear();
  }

  // 구름 (장식): 비행기 주변 8 km 상자 안에서 감아 돌림 → 어디로 날아가도 항상 구름이 있음 (멀티는 칸을 그릴 때마다 그 사람 주변으로)
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const CLOUD_BOX = 8000;
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  const clouds = [];
  for (let i = 0; i < 120; i++) {
    const c = new THREE.Mesh(new THREE.SphereGeometry(15 + rand() * 25, 10, 8), cloudMat);
    c.scale.y = 0.4;
    c.userData.base = { x: rand() * CLOUD_BOX, y: 150 + rand() * 250, z: rand() * CLOUD_BOX };
    scene.add(c);
    clouds.push(c);
  }
  const wrap = (v, center) => center + ((((v - center) % CLOUD_BOX) + CLOUD_BOX * 1.5) % CLOUD_BOX) - CLOUD_BOX / 2;
  const placeClouds = pos => { for (const c of clouds) c.position.set(wrap(c.userData.base.x, pos.x), c.userData.base.y, wrap(c.userData.base.z, pos.z)); };

  // 목적지 표지 기둥: 안개를 무시해서 멀리서도 보임
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(6, 6, 400, 16, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd23f, transparent: true, opacity: 0.45, fog: false, side: THREE.DoubleSide, depthWrite: false }));
  beacon.visible = false;
  scene.add(beacon);

  // 착륙 유도 게이트: 목적지 활주로 끝에서 바깥으로, 활공각을 따라 점점 높아지는 사각 틀 (멀티는 사람마다 자기 번호 활주로로)
  const gateMat = new THREE.MeshBasicMaterial({ color: 0x7ff0ff, transparent: true, opacity: 0.55, depthWrite: false });
  let destId = null;
  function buildGates(group, a) {
    group.traverse(o => o.geometry?.dispose());
    group.clear();
    group.userData.center = null;
    if (!a) return;
    const ap = approachInfo(a);
    const slope = Math.tan(G.glideSlopeDeg * Math.PI / 180);
    for (let k = 1; k <= G.gateCount; k++) {
      const d = k * G.gateSpacingM;
      // 활공 경로가 틀 가운데를 지나게. 활주로 가까이는 땅에 묻히지 않게 아래 변을 1 m에서 자름
      const pathY = d * slope;
      const bottom = Math.max(1, pathY - G.gateHeightM / 2), top = Math.max(bottom + 20, pathY + G.gateHeightM / 2);
      const g = makeGate(G.gateWidthM, top - bottom, gateMat);
      g.position.set(ap.threshold.x - ap.landDir.x * d, bottom, ap.threshold.z - ap.landDir.z * d);
      g.rotation.y = compassToHeading(ap.compass);
      group.add(g);
    }
    group.userData.center = { x: a.x, z: a.z };
  }
  const gatesNear = (group, pos) => { const gc = group.userData.center; return !!gc && Math.hypot(pos.x - gc.x, pos.z - gc.z) < G.showWithinM; };

  // ---- 보는 사람 (viewer) ----
  function makeViewer({ cam, groundSizeM, lane = 1 }) {
    const plane = new THREE.Group();
    plane.rotation.order = 'YXZ';   // 요 → 피치 → 롤 순서 (비행기 자세 표준 순서)
    scene.add(plane);
    // 그림자 원 (고도 감각용)
    const shadow = new THREE.Mesh(new THREE.CircleGeometry(3, 20),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25 }));
    shadow.rotation.x = -Math.PI / 2;
    scene.add(shadow);
    const gates = new THREE.Group();
    scene.add(gates);
    // 폭발 효과: 불덩이 + 연기 + 파편. 1초 남짓 커지며 사라짐
    const boom = makeExplosion();
    scene.add(boom.group);
    const v = {
      camera: cam, plane, shadow, gates, boom, lane,
      ground: makeGround(groundSizeM),
      mesh: null, key: '', materials: [], opacity: 1, label: null,
      camGoal: new THREE.Vector3(), distanceM: C.distanceM,
      emitAcc: 0, watching: null, baseFov: FX.fovBaseDeg,
      actors: null,   // 멀티 아이템 연출 (makeActors)
      setPlane(model, color, translucent = false) {
        if (model + color === v.key) return;
        v.key = model + color;
        if (v.mesh) { plane.remove(v.mesh.group); v.mesh.dispose(); }
        v.mesh = buildPlane(model, color);
        plane.add(v.mesh.group);
        v.materials = [];
        v.mesh.group.traverse(o => { if (o.material && !v.materials.includes(o.material)) v.materials.push(o.material); });
        // 멀티: 다른 칸에서 반투명으로 그릴 수 있게 처음부터 투명 재질 (불투명도만 바꿈 → 재질을 다시 만들지 않음)
        if (translucent) for (const m of v.materials) m.transparent = true;
        v.opacity = 1;
      },
      setOpacity(o) {
        if (o === v.opacity) return;
        v.opacity = o;
        for (const m of v.materials) m.opacity = o;
      },
      /** 비행기·그림자·닉네임표를 자세 s로 */
      place(s, dt) {
        plane.position.set(s.pos.x, s.pos.y, s.pos.z);
        plane.rotation.set(s.pitch, s.heading, -s.bank);
        for (const sp of v.mesh.spinners) sp.rotation.z += s.speed * dt * 2;
        shadow.position.set(s.pos.x, 0.2, s.pos.z);
        v.label?.position.set(s.pos.x, s.pos.y + MU.labelHeightM, s.pos.z);
      },
      // 카메라: 비행기 진행 방향(요)만 따라감 — 롤까지 따라가면 화면이 같이 기울어 어지러움
      goal(s) {
        return v.camGoal.set(
          s.pos.x + Math.sin(s.heading) * v.distanceM,
          s.pos.y + C.heightM,
          s.pos.z + Math.cos(s.heading) * v.distanceM);
      },
      follow(s, dt, followCamera) {
        if (followCamera) cam.position.lerp(v.goal(s), 1 - Math.exp(-C.followPerS * dt)); // 프레임레이트와 무관하게 부드럽게
        cam.lookAt(s.pos.x, s.pos.y + 2, s.pos.z);
      },
      setVisible(on) {
        plane.visible = shadow.visible = gates.visible = v.ground.mesh.visible = on;
        if (v.label) v.label.visible = on;
      },
      dispose() {
        if (v.actors) { v.actors.dispose(); v.actors = null; }
        for (const o of [plane, shadow, gates, boom.group]) scene.remove(o);
        v.mesh?.dispose();
        shadow.geometry.dispose(); shadow.material.dispose();
        gates.traverse(o => o.geometry?.dispose());
        v.ground.dispose();
        if (v.label) { scene.remove(v.label); v.label.material.map.dispose(); v.label.material.dispose(); }
      },
    };
    return v;
  }

  // 싱글: 카메라 하나, 비행기는 디자인 탭에서 고른 기체·색 (planeModels.js). 앞 = -Z. 모양만 다르고 성능·충돌은 같음
  const single = makeViewer({ cam: camera, groundSizeM: 2 * W.viewFarM });
  single.setPlane(DEFAULT_DESIGN.model, DEFAULT_DESIGN.color);
  let collected = new Set();      // 이번 판에 통과한 고리 id (run.collected를 그대로 받음)

  // 멀티 (setMulti ~ setSingle): 사람마다 viewer
  let multi = null;               // { viewers: [] }

  // 효과 입자 (부스터 꼬리 흔적, 역부스터 연기, 고리 통과 반짝임). 한 InstancedMesh로 그림
  const particles = createParticles(scene);
  let fxState = { boosts: 0, slow: false };
  const tmpV = new THREE.Vector3();

  // 부스터: 날개 끝에서 하얀 흔적 / 역부스터: 꼬리에서 회색 연기 (멀티는 사람마다 v.emitAcc)
  function emitTrail(v, s, fx, dt, flying, yellowAt = 3) {   // yellowAt: 이 개수부터 노란 흔적 (싱글 3, 멀티 2 = 정답+아이템 부스터)
    const plane = v.plane;
    const moving = flying && !s.frozen && s.speed > 5;
    if (moving && (fx.boosts > 0 || fx.slow)) {
      v.emitAcc += dt * FX.trailEmitPerS;
      plane.updateMatrixWorld();
      const pts = fx.slow ? [FX.smokePoint] : FX.trailPoints;
      const color = fx.slow ? 0x666666 : fx.boosts >= yellowAt ? 0xffd23f : 0xd8f6ff;
      const size = fx.slow ? FX.smokeSizeM : FX.trailSizeM + FX.trailSizePerBoostM * fx.boosts;
      // 흔적 조각을 진행 방향으로 늘여서 이어진 줄처럼 보이게 (조각 사이 거리 = 속도 / 초당 개수)
      const stretch = Math.max(1, s.speed / FX.trailEmitPerS / (2 * size));
      while (v.emitAcc >= 1) {
        v.emitAcc--;
        for (const p of pts) {
          plane.localToWorld(tmpV.set(p[0], p[1], p[2]));
          particles.spawn(tmpV.x, tmpV.y, tmpV.z, 0, fx.slow ? 1.5 : 0, 0, FX.trailLifeS, size, color, plane.quaternion, stretch);
        }
      }
    } else v.emitAcc = 0;
  }
  // 시야각은 부스터가 많을수록 넓어짐 (속도감)
  function easeFov(cam, base, fx, dt) {
    const fov = base + (fx?.slow ? FX.fovSlowDeg : Math.min(FX.fovMaxExtraDeg, FX.fovPerBoostDeg * (fx?.boosts ?? 0)));
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * (1 - Math.exp(-3 * dt));
      cam.updateProjectionMatrix();
    }
  }
  function updateEffects(s, dt, flying) {
    emitTrail(single, s, fxState, dt, flying);
    particles.update(dt);
    easeFov(camera, FX.fovBaseDeg, fxState, dt);
  }

  const viewerOf = i => multi ? multi.viewers[i] : single;

  return {
    /** 폭발 (i = 멀티 플레이어 순번, 싱글 0) */
    explode(pos, i = 0) { viewerOf(i)?.boom.start(pos); },
    clearExplosion(i = null) {
      if (i != null) return viewerOf(i)?.boom.stop();
      single.boom.stop();
      for (const v of multi?.viewers ?? []) v.boom.stop();
    },
    snapCamera(s, i = 0) { const v = viewerOf(i); v.camera.position.copy(v.goal(s)); if (!multi) particles.clear(); },
    /** 비행기 디자인 바꾸기 (모양만, 싱글) */
    setPlane: (model, color) => single.setPlane(model, color),
    /** 부스터 개수·역부스터 여부 → 꼬리 흔적·시야각 효과 */
    setEffects(e) { fxState = e; },
    /** 고리 통과 반짝임: 고리 위치 r {x,y,z} */
    ringBurst(r) {
      for (let i = 0; i < FX.ringBurstCount; i++) {
        const a = Math.random() * Math.PI * 2, sp = 15 + Math.random() * 20;
        particles.spawn(r.x, r.y, r.z, Math.cos(a) * sp, Math.sin(a) * sp, (Math.random() - 0.5) * 10,
          FX.ringBurstLifeS, 0.9, Math.random() < 0.5 ? 0xff4fd8 : 0xfff0a0);
      }
    },
    /** 이번 판에 통과한 고리 집합 (숨김 처리용, 싱글) */
    setCollectedRings(set) { collected = set; },
    setDestination(id) {
      destId = id;
      setRingDestination(id);   // 고리 방향은 목적지를 바라보므로 새로 만듦
      clearRings();
      const a = id && airportById(id);
      beacon.visible = !!a;
      if (a) beacon.position.set(a.x, 200, a.z);
      buildGates(single.gates, a || null);
      for (const v of multi?.viewers ?? []) buildGates(v.gates, a ? laneAirport(a, v.lane) : null);
    },

    /**
     * 멀티 시작: players = [{ lane, model, color, nickname, slotColor }] (칸 순서). 평행 활주로는 world.setRunwayLanes로 먼저 바꿔 둠
     * laneColors = 활주로 1~4번 색 (사람이 없는 번호는 null)
     */
    setMulti(players, laneColors) {
      this.setSingle();
      rebuildRunways(laneColors);
      scene.fog.near = MU.fogNearM; scene.fog.far = MU.fogFarM;
      single.setVisible(false);
      const n = players.length;
      const viewers = players.map(p => {
        const cam = new THREE.PerspectiveCamera(MU.fovDegByPlayers[n] ?? FX.fovBaseDeg, 1, 0.5, MU.viewFarM);
        const v = makeViewer({ cam, groundSizeM: 2 * MU.viewFarM, lane: p.lane });
        v.distanceM = MU.cameraDistanceMByPlayers[n] ?? C.distanceM;
        v.baseFov = cam.fov;
        v.actors = makeActors(scene);
        v.setPlane(p.model, p.color, true);
        v.label = makeLabel(p.nickname, p.slotColor);
        scene.add(v.label);
        return v;
      });
      multi = { viewers };
      renderer.setPixelRatio(Math.min(devicePixelRatio, MU.maxPixelRatio));
      this.setDestination(destId);
    },
    /** 멀티 끝: 싱글 화면으로 (활주로는 world.setRunwayLanes(1) 뒤에 부름) */
    setSingle() {
      if (multi) for (const v of multi.viewers) v.dispose();
      const was = !!multi;
      multi = null;
      renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
      scene.fog.near = W.fogNearM; scene.fog.far = W.fogFarM;
      single.setVisible(true);
      single.ground.key = '';
      if (was) { rebuildRunways(); this.setDestination(destId); }
    },
    get isMulti() { return !!multi; },

    render(s, dt, followCamera) {
      const ground = single.ground;
      if (ground.follow(s.pos.x, s.pos.z)) pruneChunks(s.pos.x, s.pos.z);
      const loadR = radiusChunks(W.chunkLoadRadiusM);
      updateChunks([s.pos], loadR);
      updateRings([s.pos], loadR);
      showRings(collected);
      placeClouds(s.pos);
      single.gates.visible = gatesNear(single.gates, s.pos);
      single.place(s, dt);
      updateEffects(s, dt, followCamera);
      single.boom.update(dt);
      single.follow(s, dt, followCamera);
      renderer.render(scene, camera);
    },

    /**
     * 멀티 칸 그리기. views[i] = { pose, rect: { x, y, w, h } (CSS px, 왼쪽 위 기준), collected, follow,
     *   watch: 이 칸에서 볼 사람 순번 (기본 i, 관전이면 다른 사람), fx: { boosts, slow, ice, angel, devil, flying } | null }
     * views 순서 = setMulti의 players 순서
     */
    renderSplit(views, dt) {
      if (!multi) return;
      const vs = multi.viewers;
      const pts = views.map(v => v.pose.pos);
      const loadR = radiusChunks(MU.chunkLoadRadiusM);
      let moved = false;
      views.forEach((v, i) => { if (vs[i].ground.follow(v.pose.pos.x, v.pose.pos.z)) moved = true; });
      if (moved) pruneChunksAround(pts);
      updateChunks(pts, loadR);
      updateRings(pts, loadR);

      views.forEach((v, i) => {
        vs[i].place(v.pose, dt);
        vs[i].boom.update(dt);
        if (v.fx) emitTrail(vs[i], v.pose, v.fx, dt, v.fx.flying, 2);
        vs[i].actors?.update(v.pose, v.fx, dt);
      });
      particles.update(dt);

      const H = innerHeight;
      renderer.setScissorTest(true);
      views.forEach((v, i) => {
        const me = vs[i], r = v.rect;
        const t = v.watch ?? i, tv = views[t];   // 이 칸이 따라보는 사람
        vs.forEach((o, j) => {
          o.ground.mesh.visible = j === t;
          o.gates.visible = j === t && gatesNear(o.gates, tv.pose.pos);
          o.setOpacity(j === t ? 1 : MU.otherPlaneOpacity);
          o.label.visible = j !== t;
        });
        showRings(tv.collected);
        placeClouds(tv.pose.pos);
        const aspect = r.w / Math.max(1, r.h);
        if (Math.abs(me.camera.aspect - aspect) > 1e-3) { me.camera.aspect = aspect; me.camera.updateProjectionMatrix(); }
        if (me.watching !== t) { me.watching = t; me.camera.position.copy(me.goal(tv.pose)); }   // 관전 대상이 바뀌면 카메라를 바로 옮김
        easeFov(me.camera, me.baseFov, tv.fx, dt);
        me.follow(tv.pose, dt, v.follow !== false);
        renderer.setViewport(r.x, H - r.y - r.h, r.w, r.h);
        renderer.setScissor(r.x, H - r.y - r.h, r.w, r.h);
        renderer.render(scene, me.camera);
      });
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, innerWidth, innerHeight);
    },
  };
}

// 멀티 아이템 연출 (멀티 명세 7.2): 그림 글자 스프라이트
//   천사 😇 = 아이템 부스터 동안 비행기 뒤에서 밀어 줌 / 사탄 😈 = 얼음(입김 💨 + 얼음 덩어리) · 저길보세요(삼지창 🔱으로 찌름)
//   사탄은 맞는 순간 멀리서 actorArriveS초 동안 날아옴
function makeActors(scene) {
  const S = MU.actorSizeM;
  const angel = makeEmojiSprite('😇', S), devil = makeEmojiSprite('😈', S);
  const breath = makeEmojiSprite('💨', S * 0.7), fork = makeEmojiSprite('🔱', S * 0.8);
  const ice = new THREE.Mesh(new THREE.IcosahedronGeometry(7, 1),
    new THREE.MeshLambertMaterial({ color: 0xbfefff, transparent: true, opacity: 0.45, depthWrite: false, flatShading: true }));
  ice.scale.set(1, 0.55, 1.15);
  const all = [angel, devil, breath, fork, ice];
  for (const o of all) { o.visible = false; scene.add(o); }
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3();
  let time = 0, devilT = 0, lastDevil = null;
  // 비행기 기준 위치 (앞 = -Z, 위 = +Y, 오른쪽 = +X) → 세계 좌표 (요만 따라감)
  const at = (o, s, x, y, z) => {
    e.set(0, s.heading, 0); q.setFromEuler(e);
    p.set(x, y, z).applyQuaternion(q);
    o.position.set(s.pos.x + p.x, s.pos.y + p.y, s.pos.z + p.z);
  };
  return {
    update(s, fx, dt) {
      time += dt;
      const bob = Math.sin(time * 6) * 0.4;
      angel.visible = !!fx?.angel;
      if (angel.visible) at(angel, s, 0, 2.2 + bob, 8 + Math.sin(time * 12) * 0.6);   // 뒤에서 밀기 (앞뒤로 콩콩)
      const d = fx?.devil ?? null;
      if (d !== lastDevil) { lastDevil = d; devilT = 0; }
      devilT += dt;
      const arrive = Math.min(1, devilT / MU.actorArriveS), far = (1 - arrive) * 40;
      devil.visible = !!d;
      breath.visible = d === 'ice' && arrive >= 1;
      fork.visible = d === 'turn';
      ice.visible = !!fx?.ice;
      if (d === 'ice') {
        at(devil, s, -7 - far, 2.5 + bob, -6 - far * 0.5);       // 왼쪽 앞에서 입김
        at(breath, s, -3.8, 1.6, -3.5);
        breath.material.rotation = Math.sin(time * 10) * 0.2;
      } else if (d === 'turn') {
        at(devil, s, 6 + far, 1.5 + bob, -9 - far * 0.5);        // 오른쪽 앞에서 기수를 콕
        at(fork, s, 4, 1, -7 + Math.sin(time * 14) * 0.5);
      }
      if (ice.visible) { ice.position.set(s.pos.x, s.pos.y, s.pos.z); ice.rotation.y = s.heading; }
    },
    dispose() {
      for (const o of all) { scene.remove(o); o.geometry?.dispose(); o.material.map?.dispose(); o.material.dispose(); }
    },
  };
}
function makeEmojiSprite(ch, sizeM) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.font = '100px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(sizeM, sizeM, 1);
  return s;
}

// 닉네임표 (멀티): 자리 색 바탕 글자. 화면에서 늘 같은 크기 (멀리 있어도 읽히게)
function makeLabel(text, color) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d');
  const font = 'bold 44px "Malgun Gothic", sans-serif';
  g.font = font;
  const w = Math.ceil(g.measureText(text).width) + 36;
  c.width = w; c.height = 64;
  g.font = font;
  g.fillStyle = color;
  g.beginPath(); g.roundRect(0, 0, w, 64, 18); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, w / 2, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, sizeAttenuation: false, fog: false, depthTest: false, transparent: true }));
  const h = 0.05;
  s.scale.set(h * w / 64, h, 1);
  s.renderOrder = 10;
  return s;
}

// 활주로 한 개: 아스팔트 + 중앙선 + 양 끝 시작선 줄무늬. 그룹 안에서는 -Z 방향으로 뻗음
// lane (멀티 평행 활주로): { no: 번호, color: 자리 색(사람이 없으면 null), look: 쓰는 방향 +1/-1 } → 양옆 색 띠 + 진입하는 끝에 번호
function makeRunway(a, lane = null) {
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
  if (lane) {
    if (lane.color) for (const side of [-1, 1]) flat(2.5, L, lane.color, side * (Wd / 2 - 1.25), 0, 0.12);
    // 번호: 이 활주로로 들어오는 사람이 똑바로 읽게 (그룹 안 -Z = 활주로 방향. look이 -1이면 반대 끝에서 들어옴)
    const tex = makeNumberTexture(lane.no, lane.color);
    const num = new THREE.Mesh(new THREE.PlaneGeometry(Wd * 0.7, Wd * 0.7), new THREE.MeshLambertMaterial({ map: tex, transparent: true }));
    num.rotation.x = -Math.PI / 2;
    if (lane.look < 0) num.rotation.z = Math.PI;
    num.position.set(0, 0.16, lane.look * (L / 2 - 20 - 25));
    g.add(num);
  }
  g.position.set(a.x, 0, a.z);
  g.rotation.y = compassToHeading(a.runwayHeading);
  return g;
}

// 활주로 번호 글자 (자리 색, 사람이 없는 번호는 흰색)
function makeNumberTexture(no, color) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  g.font = 'bold 110px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillStyle = color ?? '#ffffff';
  g.fillText(String(no), 64, 70);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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

// 청크 하나의 메시: 건물(창문 텍스처, 한 덩어리) + 산(원뿔, 한 덩어리)
function makeChunkGroup(obstacles, buildingMat, mountainMat) {
  const g = new THREE.Group();
  const boxes = obstacles.filter(o => o.type === 'box');
  const cones = obstacles.filter(o => o.type === 'cone');
  if (boxes.length) g.add(new THREE.Mesh(makeBuildingGeometry(boxes), buildingMat));
  if (cones.length) g.add(new THREE.Mesh(mergeGeometries(cones.map(makeMountainGeometry)), mountainMat));
  return g;
}

// 건물 상자들을 하나의 지오메트리로: 옆면 4개 + 지붕. 옆면 UV는 실제 크기 / 창문 크기 → 창문이 늘어나지 않음
function makeBuildingGeometry(buildings) {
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
  return geo;
}

// 산 하나: 로우폴리 원뿔. 아래는 초록, 위로 갈수록 갈색, 높은 산은 꼭대기에 눈
function makeMountainGeometry(m) {
  const geo = new THREE.ConeGeometry(m.r, m.h, 9, 3).toNonIndexed();
  geo.rotateY(m.seed * Math.PI * 2);
  geo.translate(m.x, m.h / 2, m.z);
  const pos = geo.attributes.position, col = [];
  const green = new THREE.Color(0x4f7d3a), brown = new THREE.Color(0x7a6a4f), snow = new THREE.Color(0xf2f4f7), c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / m.h;
    c.copy(green).lerp(brown, Math.min(1, t * 1.4));
    if (m.h > 220 && t > 0.75) c.copy(snow);
    col.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.deleteAttribute('uv');
  return geo;
}

// 착륙 유도 게이트 하나: 가운데가 빈 사각 틀 (아래 변이 y=0)
function makeGate(w, h, mat) {
  const g = new THREE.Group();
  const t = 1.5;   // 틀 두께 [m]
  const bar = (bw, bh, x, y) => { const m = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, t), mat); m.position.set(x, y, 0); g.add(m); };
  bar(w, t, 0, 0); bar(w, t, 0, h); bar(t, h, -w / 2, h / 2); bar(t, h, w / 2, h / 2);
  return g;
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

// 입자 묶음: 위치·속도·수명. 수명이 다할수록 작아짐 (투명도 대신 크기로 사라지는 느낌)
function createParticles(scene) {
  const N = FX.maxParticles;
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 6, 4),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.75, depthWrite: false }), N);
  mesh.frustumCulled = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const color = new THREE.Color();
  for (let i = 0; i < N; i++) mesh.setColorAt(i, color.set(0xffffff));
  scene.add(mesh);
  const list = Array.from({ length: N }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 0, size: 0, stretch: 1, q: new THREE.Quaternion() }));
  const m4 = new THREE.Matrix4(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  let next = 0;
  const hideAll = () => { for (const p of list) p.life = 0; };
  return {
    /** quat·stretch: 주면 그 방향(비행기 앞뒤 = z)으로 stretch배 늘인 조각 */
    spawn(x, y, z, vx, vy, vz, life, size, hex, quat = null, stretch = 1) {
      const i = next; next = (next + 1) % N;   // 다 차면 가장 오래된 것부터 덮어씀
      Object.assign(list[i], { x, y, z, vx, vy, vz, age: 0, life, size, stretch });
      if (quat) list[i].q.copy(quat); else list[i].q.identity();
      mesh.setColorAt(i, color.set(hex));
      mesh.instanceColor.needsUpdate = true;
    },
    clear: hideAll,
    update(dt) {
      for (let i = 0; i < N; i++) {
        const p = list[i];
        let sc = 0;
        if (p.life > 0 && (p.age += dt) < p.life) {
          p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
          p.vx *= 0.96; p.vy *= 0.96; p.vz *= 0.96;   // 공기 저항
          sc = p.size * (1 - p.age / p.life);
        } else p.life = 0;
        m4.compose(pos.set(p.x, p.y, p.z), p.q, scl.set(sc, sc, sc * p.stretch));
        mesh.setMatrixAt(i, m4);
      }
      mesh.instanceMatrix.needsUpdate = true;
    },
  };
}
