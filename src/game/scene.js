// 3D 장면: 땅, 활주로, 임시 건물·구름, 비행기, 카메라 (기존 시뮬레이션에서 옮김)
import * as THREE from 'three';
import gameplay from '../../config/gameplay.json';

const C = gameplay.camera;

export function createScene(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b5e0);
  scene.fog = new THREE.Fog(0x87b5e0, 300, 1800);

  const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.5, 3000);
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x557744, 0.9));
  const sun = new THREE.DirectionalLight(0xffffff, 1.2);
  sun.position.set(200, 400, 100);
  scene.add(sun);

  // 땅 + 격자 (속도감·높이감용)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshLambertMaterial({ color: 0x6aa84f }));
  ground.rotation.x = -Math.PI / 2;
  scene.add(ground);
  const grid = new THREE.GridHelper(6000, 120, 0x4e8a3a, 0x4e8a3a);
  grid.position.y = 0.05;
  scene.add(grid);

  // 활주로: 시작점에서 -Z 방향으로 500 m (2단계에서 서울·인천 고정 레이아웃으로 교체)
  const runway = new THREE.Mesh(new THREE.PlaneGeometry(24, 500), new THREE.MeshLambertMaterial({ color: 0x444444 }));
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(0, 0.1, -230);
  scene.add(runway);
  const lineGeo = new THREE.PlaneGeometry(1, 12), lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  for (let z = 0; z < 480; z += 30) {
    const line = new THREE.Mesh(lineGeo, lineMat);
    line.rotation.x = -Math.PI / 2;
    line.position.set(0, 0.15, -z);
    scene.add(line);
  }

  // 임시 건물/구름 (위치 감각용, 충돌 없음). 고정 시드라 매번 같은 배치
  let seed = 7;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const boxGeo = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 250; i++) {
    const x = (rand() - 0.5) * 3000, z = (rand() - 0.5) * 3000;
    if (Math.abs(x) < 40 && z < 30 && z > -520) continue; // 활주로 위는 비움
    const h = 10 + rand() * 50;
    const b = new THREE.Mesh(boxGeo, new THREE.MeshLambertMaterial({
      color: new THREE.Color().setHSL(0.08 + rand() * 0.1, 0.3, 0.45 + rand() * 0.2) }));
    b.scale.set(10 + rand() * 15, h, 10 + rand() * 15);
    b.position.set(x, h / 2, z);
    scene.add(b);
  }
  const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
  for (let i = 0; i < 60; i++) {
    const c = new THREE.Mesh(new THREE.SphereGeometry(15 + rand() * 25, 10, 8), cloudMat);
    c.scale.y = 0.4;
    c.position.set((rand() - 0.5) * 3000, 120 + rand() * 150, (rand() - 0.5) * 3000);
    scene.add(c);
  }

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

  return {
    snapCamera(s) { camera.position.copy(goal(s)); },
    render(s, dt, followCamera) {
      plane.position.set(s.pos.x, s.pos.y, s.pos.z);
      plane.rotation.set(s.pitch, s.heading, -s.bank);
      prop.rotation.z += s.speed * dt * 2;
      shadow.position.set(s.pos.x, 0.2, s.pos.z);
      if (followCamera) camera.position.lerp(goal(s), 1 - Math.exp(-C.followPerS * dt)); // 프레임레이트와 무관하게 부드럽게
      camera.lookAt(s.pos.x, s.pos.y + 2, s.pos.z);
      renderer.render(scene, camera);
    },
  };
}
