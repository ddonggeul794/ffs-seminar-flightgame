// 로그인과 프로필 (명세 7장): 게스트(익명) / 이메일+비밀번호 / 카카오
import { supabase } from './client.js';

export const account = {
  user: null,      // auth 사용자
  profile: null,   // { id, nickname, role, is_guest, plane_model, plane_color }
  onChange: () => {},
  get isGuest() { return !!this.profile?.is_guest; },
  get isAdmin() { return this.profile?.role === 'admin'; },
};

// 로그인 상태가 바뀔 때마다 프로필을 다시 읽음 (카카오 로그인은 페이지가 돌아오면서 여기로 들어옴)
export async function initAccount() {
  if (!supabase) return;
  supabase.auth.onAuthStateChange(() => {
    // 콜백 안에서 바로 다른 supabase 호출을 기다리면 막힐 수 있어서 다음 틱으로 미룸
    setTimeout(refreshAccount, 0);
  });
  await refreshAccount();
}

// 알림이 거의 동시에 여러 번 오면 늦게 온 옛 상태가 새 상태를 덮어쓸 수 있음 (게스트로 들어왔는데 로그인 창이 다시 뜨던 버그)
// → 알림 내용 대신 항상 지금 세션을 다시 읽고, 가장 마지막 호출만 반영
let refreshSeq = 0;
async function refreshAccount() {
  const my = ++refreshSeq;
  const { data } = await supabase.auth.getSession();
  if (my !== refreshSeq) return;
  const user = data.session?.user ?? null;
  if (user && user.id === account.user?.id && account.profile) { account.user = user; return; }   // 토큰 갱신 등: 그대로
  let profile = null;
  if (user) {
    // 가입 직후엔 트리거가 프로필을 만드는 중일 수 있어서 몇 번 다시 시도
    for (let i = 0; i < 5 && !profile; i++) {
      const res = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
      if (my !== refreshSeq) return;
      profile = res.data;
      if (!profile) await new Promise(r => setTimeout(r, 400));
    }
  }
  if (my !== refreshSeq) return;
  account.user = user;
  account.profile = profile;
  account.onChange();
}

export async function signInGuest() {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(koError(error));
}

// ---- 아이디 로그인 (2026-12-05 사용자 요청) ----
// Supabase 로그인은 이메일이 필요해서, 아이디를 안에서만 쓰는 가짜 이메일 "아이디@ID_DOMAIN"으로 바꿔 씀.
// 메일은 실제로 보내지 않음 (Supabase의 Confirm email이 꺼져 있어야 함). .invalid는 실제로 존재할 수 없는 예약 도메인
const ID_DOMAIN = 'id.ffs-flight.invalid';
export const ID_RULE = /^[a-z0-9_]{3,20}$/;
const idToEmail = id => `${id}@${ID_DOMAIN}`;
const normId = id => String(id ?? '').trim().toLowerCase();

export async function signInId(id, password) {
  id = normId(id);
  if (!ID_RULE.test(id)) throw new Error('아이디는 영문 소문자·숫자·_ 3~20자예요');
  const { error } = await supabase.auth.signInWithPassword({ email: idToEmail(id), password });
  if (error) throw new Error(/Invalid login credentials/i.test(error.message) ? '아이디 또는 비밀번호가 틀렸어요' : koError(error));
}

export async function signUpId(id, password, nickname) {
  id = normId(id);
  if (!ID_RULE.test(id)) throw new Error('아이디는 영문 소문자·숫자·_ 3~20자예요');
  const { data, error } = await supabase.auth.signUp({
    email: idToEmail(id), password,
    options: { data: { nickname, login_id: id } },
  });
  if (error) throw new Error(/already registered|already been registered|already exists/i.test(error.message) ? '이미 있는 아이디예요. 다른 아이디를 써 주세요' : koError(error));
  // Confirm email이 켜져 있으면 세션이 안 옴 (가짜 주소라 확인 메일을 받을 수 없음)
  if (!data.session) throw new Error('가입 확인 메일 설정이 켜져 있어서 아이디 가입을 끝낼 수 없어요 (운영자: Supabase에서 Confirm email 끄기)');
}

export async function signInEmail(email, password) {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(koError(error));
}

/** 반환: true = 바로 로그인됨, false = 확인 메일을 눌러야 함 */
export async function signUpEmail(email, password, nickname) {
  const { data, error } = await supabase.auth.signUp({
    email, password,
    options: { data: { nickname }, emailRedirectTo: location.href.split('#')[0] },
  });
  if (error) throw new Error(koError(error));
  return !!data.session;
}

export async function signInKakao() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'kakao',
    options: { redirectTo: location.href.split('#')[0].split('?')[0] },
  });
  if (error) throw new Error(koError(error));
}

export async function signOut() {
  await supabase.auth.signOut();
}

export async function updateNickname(nickname) {
  const { error } = await supabase.from('profiles').update({ nickname }).eq('id', account.user.id);
  if (error) throw new Error(koError(error));
  account.profile.nickname = nickname;
  account.onChange();
}

// 자주 나오는 오류를 한국어로
function koError(e) {
  const m = e?.message ?? String(e);
  if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 틀렸어요';
  if (/Email not confirmed/i.test(m)) return '메일함에서 가입 확인 링크를 먼저 눌러 주세요';
  if (/already registered|already been registered/i.test(m)) return '이미 가입된 이메일이에요. 로그인해 주세요';
  if (/Password should be at least/i.test(m)) return '비밀번호는 6자 이상이어야 해요';
  if (/Anonymous sign-ins are disabled/i.test(m)) return '게스트 로그인이 꺼져 있어요 (Supabase 설정에서 Anonymous sign-ins 켜기)';
  if (/provider is not enabled|Unsupported provider/i.test(m)) return '카카오 로그인이 아직 설정되지 않았어요';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return '로그인 서버에 연결하지 못했어요. 인터넷 연결을 확인하세요';
  if (/rate limit/i.test(m)) return '요청이 너무 많아요. 잠시 후 다시 해 주세요';
  if (/check constraint|nickname/i.test(m)) return '닉네임은 1~20자여야 해요';
  return m;
}
