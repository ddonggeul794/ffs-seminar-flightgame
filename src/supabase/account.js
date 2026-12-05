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
  supabase.auth.onAuthStateChange((event, session) => {
    // 콜백 안에서 바로 다른 supabase 호출을 기다리면 막힐 수 있어서 다음 틱으로 미룸
    setTimeout(() => setUser(session?.user ?? null), 0);
  });
  const { data } = await supabase.auth.getSession();
  await setUser(data.session?.user ?? null);
}

async function setUser(user) {
  if (user?.id === account.user?.id && account.profile) { account.user = user; return; }
  account.user = user;
  account.profile = null;
  if (user) {
    // 가입 직후엔 트리거가 프로필을 만드는 중일 수 있어서 몇 번 다시 시도
    for (let i = 0; i < 5 && !account.profile; i++) {
      const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
      account.profile = data;
      if (!data) await new Promise(r => setTimeout(r, 400));
    }
  }
  account.onChange();
}

export async function signInGuest() {
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw new Error(koError(error));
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
