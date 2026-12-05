// 비행기 디자인 목록 (명세 11장): 기체 4종 + 색 8가지. Three.js 없이 쓸 수 있게 따로 둠 (폰 컨트롤러도 씀)
// 메시 만들기는 planeModels.js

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
