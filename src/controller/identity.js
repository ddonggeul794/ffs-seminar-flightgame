// 폰이 곧 플레이어 (멀티 명세 9장): 폰 브라우저에 Supabase 익명 세션을 두고 닉네임·비행기를 profiles에 저장
// 세션은 폰 localStorage에 남아서 다음에 열면 "○○○(으)로 참가"
// Supabase 설정이 없으면(오프라인 모드) 이 폰 localStorage에 임시 id·닉네임·비행기만 둠
// identity = { userId, nickname, plane: { model, color }, guest }
import { supabase } from '../supabase/client.js';
import { normalizeDesign } from '../game/planeDesigns.js';
import gameplay from '../../config/gameplay.json';

const LOCAL_KEY = 'ffs.multi.identity';     // 오프라인 모드 신원
const PLANE_KEY = 'ffs.multi.plane';        // 마지막에 고른 비행기 (서버 저장이 실패해도 다음에 기본값)
const M = gameplay.multi;

export const cleanNickname = s => String(s ?? '').trim().slice(0, M.nicknameMaxLen);

function localPlane() {
  try { const d = JSON.parse(localStorage.getItem(PLANE_KEY)); return d && normalizeDesign(d.model, d.color); } catch { return null; }
}

/** 이 폰에 저장된 신원 (없으면 null) */
export async function loadIdentity() {
  if (!supabase) {
    try { return JSON.parse(localStorage.getItem(LOCAL_KEY)); } catch { return null; }
  }
  const { data } = await supabase.auth.getSession();
  const user = data.session?.user;
  if (!user) return null;
  const profile = await readProfile(user.id, 1);
  if (!profile) return null;
  return toIdentity(user.id, profile);
}

function toIdentity(userId, p) {
  const plane = p.plane_model ? normalizeDesign(p.plane_model, p.plane_color) : (localPlane() ?? normalizeDesign());
  return { userId, nickname: p.nickname, plane, guest: !!p.is_guest };
}

// 가입 직후엔 트리거가 프로필을 만드는 중일 수 있어서 몇 번 다시 시도
async function readProfile(id, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const { data } = await supabase.from('profiles').select('nickname, plane_model, plane_color, is_guest').eq('id', id).maybeSingle();
    if (data) return data;
    if (i < tries - 1) await new Promise(r => setTimeout(r, 400));
  }
  return null;
}

/**
 * 참가 직전: 세션이 없으면 익명 로그인, 닉네임이 다르면 저장. 반환: identity
 * 실패하면 한국어 오류를 던짐
 */
export async function ensureIdentity(nickname) {
  nickname = cleanNickname(nickname);
  if (!supabase) {
    let id = null;
    try { id = JSON.parse(localStorage.getItem(LOCAL_KEY)); } catch {}
    if (!id) id = { userId: 'local-' + crypto.randomUUID(), plane: localPlane() ?? normalizeDesign(), guest: true };
    if (nickname) id.nickname = nickname;
    if (!id.nickname) throw new Error('닉네임을 입력해 주세요');
    localStorage.setItem(LOCAL_KEY, JSON.stringify(id));
    return id;
  }
  let { data } = await supabase.auth.getSession();
  let user = data.session?.user;
  if (!user) {
    if (!nickname) throw new Error('닉네임을 입력해 주세요');
    const res = await supabase.auth.signInAnonymously();
    if (res.error) throw new Error(koError(res.error));
    user = res.data.user;
  }
  const profile = await readProfile(user.id);
  if (!profile) throw new Error('프로필을 만들지 못했어요. 잠시 후 다시 해 주세요');
  if (nickname && nickname !== profile.nickname) {
    const { error } = await supabase.from('profiles').update({ nickname }).eq('id', user.id);
    if (error) throw new Error(koError(error));
    profile.nickname = nickname;
  }
  return toIdentity(user.id, profile);
}

/** 비행기 디자인 저장 (다음에 기본값). 실패해도 게임은 계속 (이 폰에는 남음) */
export async function savePlane(identity, plane) {
  const d = normalizeDesign(plane.model, plane.color);
  localStorage.setItem(PLANE_KEY, JSON.stringify(d));
  identity.plane = d;
  if (!supabase) { localStorage.setItem(LOCAL_KEY, JSON.stringify(identity)); return; }
  await supabase.from('profiles').update({ plane_model: d.model, plane_color: d.color }).eq('id', identity.userId);
}

/** "다른 사람으로 참가": 지금 세션을 내림 (다음 참가 때 새 익명 계정) */
export async function forgetIdentity() {
  localStorage.removeItem(LOCAL_KEY);
  localStorage.removeItem(PLANE_KEY);
  if (supabase) await supabase.auth.signOut();
}

function koError(e) {
  const m = e?.message ?? String(e);
  if (/Anonymous sign-ins are disabled/i.test(m)) return '익명 로그인이 꺼져 있어요 (운영자: Supabase에서 Anonymous sign-ins 켜기)';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '서버에 연결하지 못했어요. 인터넷 연결을 확인하세요';
  if (/rate limit/i.test(m)) return '요청이 너무 많아요. 잠시 후 다시 해 주세요';
  if (/check constraint|nickname/i.test(m)) return `닉네임은 1~${M.nicknameMaxLen}자여야 해요`;
  return m;
}
