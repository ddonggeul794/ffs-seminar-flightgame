// 내 비행기 디자인 저장 (명세 7장): 로그인한 일반 계정 = profiles.plane_model/plane_color (순위표에는 안 보임, 2026-12-05 사용자 요청)
// 게스트·오프라인 모드 = 이 브라우저 localStorage만
import { supabase } from './client.js';
import { account } from './account.js';
import { normalizeDesign } from '../game/planeModels.js';

const LOCAL_KEY = 'ffs.design';
const serverSaved = () => !!(supabase && account.user && account.profile && !account.profile.is_guest);

/** 지금 쓸 디자인 { model, color } */
export function getDesign() {
  if (serverSaved()) return normalizeDesign(account.profile.plane_model, account.profile.plane_color);
  let d = {};
  try { d = JSON.parse(localStorage.getItem(LOCAL_KEY)) ?? {}; } catch {}
  return normalizeDesign(d.model, d.color);
}

/** 디자인 저장. 서버 저장이 실패하면 오류를 던짐 (화면은 이미 바뀐 값으로 보여 줌) */
export async function setDesign(model, color) {
  const d = normalizeDesign(model, color);
  localStorage.setItem(LOCAL_KEY, JSON.stringify(d));
  if (!serverSaved()) return d;
  const prev = { plane_model: account.profile.plane_model, plane_color: account.profile.plane_color };
  account.profile.plane_model = d.model;
  account.profile.plane_color = d.color;
  const { error } = await supabase.from('profiles').update({ plane_model: d.model, plane_color: d.color }).eq('id', account.user.id);
  if (error) {
    Object.assign(account.profile, prev);
    throw new Error('디자인을 서버에 저장하지 못했어요: ' + error.message);
  }
  return d;
}

/** 서버에 디자인이 아직 없는 계정이면, 이 브라우저에서 고른 것(게스트 시절 등)을 처음 한 번 올려 줌 */
export function adoptLocalDesign() {
  if (!serverSaved() || account.profile.plane_model) return;
  let d = null;
  try { d = JSON.parse(localStorage.getItem(LOCAL_KEY)); } catch {}
  if (d) setDesign(d.model, d.color).catch(() => {});
}
