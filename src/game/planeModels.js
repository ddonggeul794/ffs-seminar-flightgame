// 비행기 디자인 (명세 11장, 8단계): 기체 4종 + 색상. 모든 기체 성능·충돌 판정은 같음 (모양만 다름)
// 좌표: 앞 = -Z, 위 = +Y, 오른쪽 = +X. 크기는 충돌 구(gameplay.collision.spheres)에 맞춰
// 날개 폭 약 10 m, 길이 약 8~9 m 안으로 만듦
import * as THREE from 'three';

export const PLANE_MODELS = [
  { id: 'prop',     name: '프로펠러기' },
  { id: 'jet',      name: '제트기' },
  { id: 'airliner', name: '여객기' },
  { id: 'biplane',  name: '복엽기' },
];

export const PLANE_COLORS = [
  { id: '#e63946', name: '빨강' },
  { id: '#f77f00', name: '주황' },
  { id: '#f4c430', name: '노랑' },
  { id: '#2a9d8f', name: '청록' },
  { id: '#1d6fd8', name: '파랑' },
  { id: '#7b2cbf', name: '보라' },
  { id: '#ff5fa2', name: '분홍' },
  { id: '#2b2d42', name: '검정' },
];

export const DEFAULT_DESIGN = { model: 'prop', color: '#e63946' };

/** 저장된 값이 목록에 있는 것만 인정 (서버 값은 누구나 바꿀 수 있으니 확인해서 씀) */
export function normalizeDesign(model, color) {
  return {
    model: PLANE_MODELS.some(m => m.id === model) ? model : DEFAULT_DESIGN.model,
    color: PLANE_COLORS.some(c => c.id === color) ? color : DEFAULT_DESIGN.color,
  };
}
export const modelName = id => PLANE_MODELS.find(m => m.id === id)?.name ?? null;
export const colorName = id => PLANE_COLORS.find(c => c.id === id)?.name ?? null;

/**
 * 기체 메시 만들기. 반환: { group, spinners: 프로펠러(z축으로 돌림) 목록, dispose() }
 */
export function buildPlane(modelId, color) {
  const group = new THREE.Group();
  const spinners = [];
  const body = new THREE.MeshLambertMaterial({ color });
  // 날개는 흰색, 몸체가 밝은 색이면 회색으로 (구분되게)
  const light = new THREE.Color(color).getHSL({}).l > 0.6;
  const wing = new THREE.MeshLambertMaterial({ color: light ? 0xb8bec7 : 0xf1faee });
  const dark = new THREE.MeshLambertMaterial({ color: 0x333333 });
  const glass = new THREE.MeshLambertMaterial({ color: 0x223344 });
  const mats = [body, wing, dark, glass];
  const add = (geo, mat, x = 0, y = 0, z = 0, setup) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    setup?.(m);
    group.add(m);
    return m;
  };
  const alongZ = m => { m.rotation.x = Math.PI / 2; };
  const prop = (z, y = 0) => {
    const hub = new THREE.Group();
    hub.position.set(0, y, z);
    hub.add(new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.2, 0.08), dark));
    hub.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 2.4, 0.08), dark));
    group.add(hub);
    spinners.push(hub);
  };

  if (modelId === 'jet') {
    // 제트기: 가는 동체 + 삼각 날개 + 꼬리날개 두 장 + 꼬리 불꽃
    add(new THREE.CylinderGeometry(0.55, 0.45, 7.4, 14), body, 0, 0, 0.2, alongZ);
    add(new THREE.ConeGeometry(0.55, 2, 14), body, 0, 0, -4.4, m => { m.rotation.x = -Math.PI / 2; });
    add(new THREE.SphereGeometry(0.45, 12, 8), glass, 0, 0.45, -2.2, m => { m.scale.set(1, 0.8, 2.4); });
    add(flatShape([[-4.3, 2.6], [-4.3, 2.1], [0, -2.2], [4.3, 2.1], [4.3, 2.6], [0, 2.2]], 0.14), wing, 0, -0.1, 0);
    for (const s of [-1, 1]) add(new THREE.BoxGeometry(0.1, 1.5, 1.3), body, s * 0.6, 0.85, 3.3, m => { m.rotation.z = s * 0.35; m.rotation.x = -0.3; });
    add(flatShape([[-1.9, 4], [0, 2.8], [1.9, 4]], 0.1), wing, 0, 0.1, 0);
    add(new THREE.CylinderGeometry(0.42, 0.5, 0.5, 14), dark, 0, 0, 4.1, alongZ);
    add(new THREE.ConeGeometry(0.38, 1.4, 12), new THREE.MeshBasicMaterial({ color: 0xffa531 }), 0, 0, 4.9, m => { m.rotation.x = Math.PI / 2; });
  } else if (modelId === 'airliner') {
    // 여객기: 굵은 동체 + 뒤로 젖힌 날개 + 엔진 2개 + 높은 꼬리날개 + 창문 줄
    add(new THREE.CylinderGeometry(0.75, 0.75, 6.6, 16), wing, 0, 0, 0, alongZ);
    add(new THREE.SphereGeometry(0.75, 16, 10), wing, 0, 0, -3.3, m => { m.scale.z = 1.6; });
    add(new THREE.ConeGeometry(0.75, 2.2, 16), wing, 0, 0.15, 4.4, m => { m.rotation.x = Math.PI / 2; });
    add(new THREE.BoxGeometry(0.06, 0.18, 5.6), glass, 0.74, 0.25, 0);   // 창문 줄 (오른쪽)
    add(new THREE.BoxGeometry(0.06, 0.18, 5.6), glass, -0.74, 0.25, 0);
    add(new THREE.BoxGeometry(1.52, 0.35, 6.6), body, 0, -0.35, 0);      // 몸체 색 띠
    add(flatShape([[-4.9, 1.6], [-4.9, 0.9], [0, -1.4], [4.9, 0.9], [4.9, 1.6], [0, 0.9]], 0.14), wing, 0, -0.35, 0);
    for (const s of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.38, 0.32, 1.5, 12), body, s * 2.1, -0.85, -0.6, alongZ);
      add(new THREE.CircleGeometry(0.3, 12), dark, s * 2.1, -0.85, -1.36, m => { m.rotation.y = Math.PI; });
    }
    add(flatShape([[-1.9, 4.8], [-1.9, 4.4], [0, 3.2], [1.9, 4.4], [1.9, 4.8]], 0.1), wing, 0, 0.3, 0);
    add(flatShape([[0, 2.9], [2.2, 4.5], [2.2, 5.1], [0, 4.8]], 0.12), body, 0.06, 0.3, 0, m => { m.rotation.z = Math.PI / 2; });
  } else if (modelId === 'biplane') {
    // 복엽기: 짧은 동체 + 위·아래 날개 두 장 + 기둥 + 앞 프로펠러
    add(new THREE.CylinderGeometry(0.6, 0.3, 6.4, 12), body, 0, 0, 0.3, alongZ);
    add(new THREE.CylinderGeometry(0.62, 0.62, 0.6, 12), dark, 0, 0, -3, alongZ);
    add(new THREE.BoxGeometry(9.2, 0.12, 1.4), body, 0, 1.3, -1);
    add(new THREE.BoxGeometry(8.6, 0.12, 1.4), wing, 0, -0.45, -0.8);
    for (const s of [-1, 1]) for (const x of [1.2, 3.6]) add(new THREE.CylinderGeometry(0.05, 0.05, 1.75, 6), dark, s * x, 0.42, -0.9);
    add(new THREE.BoxGeometry(3.2, 0.1, 0.9), wing, 0, 0.15, 3.1);
    add(new THREE.BoxGeometry(0.1, 1.3, 1.0), body, 0, 0.75, 3.1);
    add(new THREE.TorusGeometry(0.4, 0.08, 6, 12), dark, 0, 0.75, -1.6, m => { m.rotation.x = Math.PI / 2; });   // 조종석 테
    prop(-3.4);
  } else {
    // 프로펠러기 (기본): 원래 모양
    add(new THREE.CylinderGeometry(0.6, 0.35, 7, 12), body, 0, 0, 0, alongZ);
    add(new THREE.ConeGeometry(0.6, 1.2, 12), body, 0, 0, -4.1, m => { m.rotation.x = -Math.PI / 2; });
    add(new THREE.BoxGeometry(10, 0.15, 1.6), wing, 0, 0, -0.5);
    add(new THREE.BoxGeometry(3.6, 0.12, 0.9), wing, 0, 0.2, 3.1);
    add(new THREE.BoxGeometry(0.12, 1.5, 1.0), body, 0, 0.9, 3.1);
    add(new THREE.SphereGeometry(0.42, 12, 8), glass, 0, 0.45, -1.8, m => { m.scale.set(1, 0.8, 2); });
    prop(-4.75);
  }

  return {
    group, spinners,
    dispose() {
      group.traverse(o => o.geometry?.dispose());
      for (const m of mats) m.dispose();
    },
  };
}

// 수평 판 (날개 등): 위에서 본 꼭짓점 [x, z] 목록 → 두께 thick [m]의 판
function flatShape(points, thick) {
  const s = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)));
  const geo = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false });
  geo.rotateX(Math.PI / 2);          // 모양의 y → 세계 z, 두께 방향 → -y
  geo.translate(0, thick / 2, 0);    // 두께 가운데를 y=0에
  return geo;
}
