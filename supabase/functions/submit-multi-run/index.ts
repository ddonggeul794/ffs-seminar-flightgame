// 멀티 기록 저장 Edge Function (멀티 명세 9·10장, M4)
// 폰이 자기 토큰(익명 세션)으로 부름: { sessionId, slot, timeMs }
// PC가 저장해 둔 방 결과(match_sessions.results)에서 이 사람·이 자리 줄을 찾아, 폰이 보낸 기록과 맞으면 runs에 mode='multi'로 저장
// 저장하는 값은 폰이 보낸 것이 아니라 방 결과의 값 (폰 값은 대조용)
// 배포: npx supabase functions deploy submit-multi-run --use-api --project-ref <프로젝트 ref>
import { createClient } from 'npm:@supabase/supabase-js@2';
import config from './config.json' with { type: 'json' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Entry = { slot: number; user_id: string; outcome: string; time_ms: number | null; place: number | null; quiz_correct: number; quiz_total: number };

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST만 받아요' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: '로그인이 필요해요' }, 401);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: '잘못된 요청' }, 400); }
  if (typeof b.sessionId !== 'string' || !UUID.test(b.sessionId)) return json({ error: '방 id가 이상해요' }, 400);
  if (!Number.isInteger(b.slot) || (b.slot as number) < 1 || (b.slot as number) > 4) return json({ error: '자리 번호가 이상해요' }, 400);
  if (!Number.isInteger(b.timeMs)) return json({ error: '시간이 이상해요' }, 400);

  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: s } = await admin.from('match_sessions').select('*').eq('id', b.sessionId).maybeSingle();
  if (!s) return json({ error: '방 결과를 찾을 수 없어요' }, 404);
  const ended = Date.parse(s.ended_at ?? s.created_at);
  if (!(Date.now() - ended < config.multiSessionMaxAgeH * 3600 * 1000)) return json({ error: '너무 오래된 방이라 저장할 수 없어요' }, 422);

  const entry = (s.results as Entry[]).find(e => e.slot === b.slot && e.user_id === user.id);
  if (!entry) return json({ error: '이 방의 내 결과가 아니에요' }, 403);
  if (entry.outcome !== 'landed' || !Number.isInteger(entry.time_ms)) return json({ error: '도착한 기록만 저장해요' }, 422);
  if (Math.abs((entry.time_ms as number) - (b.timeMs as number)) > config.toleranceMs) return json({ error: '방 결과와 기록이 달라요' }, 422);
  const target = config.targetTimeSec[s.route as keyof typeof config.targetTimeSec];
  if (!target) return json({ error: '없는 경로' }, 400);
  if ((entry.time_ms as number) < target * 1000 * config.minTimeRatio) return json({ error: '비정상적으로 빠른 기록이라 저장하지 않았어요' }, 422);

  // 이미 저장했으면 그대로 성공 (폰이 다시 보낸 경우)
  const { data: dup } = await admin.from('runs').select('id').eq('session_id', s.id).eq('user_id', user.id).maybeSingle();
  const { data: prevBest } = await admin.from('runs').select('time_ms').eq('user_id', user.id).eq('mode', 'multi')
    .eq('route', s.route).eq('program', s.program).or(`session_id.is.null,session_id.neq.${s.id}`).order('time_ms').limit(1).maybeSingle();
  const { data: profile } = await admin.from('profiles').select('plane_model, plane_color, is_guest').eq('id', user.id).single();
  if (!dup) {
    const { error } = await admin.from('runs').insert({
      user_id: user.id,
      route: s.route,
      program: s.program,
      mode: 'multi',
      session_id: s.id,
      slot: entry.slot,
      place: entry.place,
      time_ms: entry.time_ms,
      raw_time_ms: entry.time_ms,     // 멀티는 퀴즈로 시간을 빼지 않음
      quiz_correct: entry.quiz_correct,
      quiz_total: entry.quiz_total,
      input_mode: 'phone',
      verse_set: s.verse_set,
      plane_model: profile?.plane_model ?? null,
      plane_color: profile?.plane_color ?? null,
    });
    if (error) return json({ error: '저장 실패: ' + error.message }, 500);
  }
  const isBest = !prevBest || (entry.time_ms as number) < prevBest.time_ms;
  return json({ ok: true, already: !!dup, isBest, prevBestMs: prevBest?.time_ms ?? null, timeMs: entry.time_ms, place: entry.place, guest: !!profile?.is_guest });
});
