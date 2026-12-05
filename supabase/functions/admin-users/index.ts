// 운영자 계정 관리 Edge Function (2026-12-06 사용자 요청): 아이디·비번 잃어버린 사람 도와주기
//   { action: 'list', query }            → 닉네임·아이디·이메일로 계정 찾기 (최대 50명)
//   { action: 'setPassword', userId, password } → 비밀번호 새로 정하기 (원래 비번은 아무도 볼 수 없음)
// 호출한 사람이 profiles.role = 'admin'일 때만 동작. service role 키는 이 함수 안에만 있음
// 배포: npx supabase functions deploy admin-users --use-api --remote=<프로젝트 ref>
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const ID_DOMAIN = '@id.ffs-flight.invalid';   // src/supabase/account.js의 아이디 로그인 가짜 이메일

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST만 받아요' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: '로그인이 필요해요' }, 401);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: me } = await admin.from('profiles').select('role').eq('id', user.id).maybeSingle();
  if (me?.role !== 'admin') return json({ error: '운영자만 쓸 수 있어요' }, 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: '잘못된 요청' }, 400); }

  if (b.action === 'list') {
    const q = String(b.query ?? '').trim().toLowerCase();
    const users = [];
    for (let page = 1; page <= 20; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) return json({ error: error.message }, 500);
      users.push(...data.users);
      if (data.users.length < 1000) break;
    }
    const { data: profiles } = await admin.from('profiles').select('id, nickname, role, is_guest');
    const prof = new Map((profiles ?? []).map(p => [p.id, p]));
    const rows = users.map(u => {
      const p = prof.get(u.id);
      const email = u.email ?? '';
      const providers: string[] = (u.app_metadata?.providers as string[]) ?? [];
      const kind = u.is_anonymous ? 'guest' : email.endsWith(ID_DOMAIN) ? 'id' : providers.includes('kakao') ? 'kakao' : email ? 'email' : 'other';
      return {
        id: u.id,
        nickname: p?.nickname ?? '',
        role: p?.role ?? '',
        kind,
        loginId: kind === 'id' ? email.slice(0, -ID_DOMAIN.length) : kind === 'email' ? email : '',
        canSetPassword: kind === 'id' || kind === 'email',
        createdAt: u.created_at,
        lastSignIn: u.last_sign_in_at ?? null,
      };
    })
      .filter(r => r.kind !== 'guest' || q)   // 검색어가 없으면 게스트는 빼고
      .filter(r => !q || r.nickname.toLowerCase().includes(q) || r.loginId.toLowerCase().includes(q))
      .sort((a, b) => (b.lastSignIn ?? b.createdAt).localeCompare(a.lastSignIn ?? a.createdAt))
      .slice(0, 50);
    return json({ rows });
  }

  if (b.action === 'setPassword') {
    const userId = String(b.userId ?? '');
    const password = String(b.password ?? '');
    if (password.length < 6 || password.length > 72) return json({ error: '비밀번호는 6~72자로 정해 주세요' }, 400);
    const { data: target, error: e1 } = await admin.auth.admin.getUserById(userId);
    if (e1 || !target?.user) return json({ error: '없는 계정이에요' }, 404);
    if (target.user.is_anonymous || !target.user.email) return json({ error: '게스트·카카오 계정은 비밀번호가 없어요' }, 400);
    const { error } = await admin.auth.admin.updateUserById(userId, { password });
    if (error) return json({ error: error.message }, 500);
    return json({ ok: true });
  }

  return json({ error: '없는 동작' }, 400);
});
