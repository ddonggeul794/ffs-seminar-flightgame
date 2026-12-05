// 기록 저장 Edge Function (명세 8장 "기록 검증"): 로그인한 사용자의 착륙 기록을 최소 검증한 뒤 runs에 넣는다
// 완벽한 부정 방지가 목표는 아님 — 목표 시간 대비 비정상적으로 빠른 기록과 계산이 안 맞는 기록만 거부
// 배포: npx supabase functions deploy submit-run --use-api --remote=<프로젝트 ref>
import { createClient } from 'npm:@supabase/supabase-js@2';
import config from './config.json' with { type: 'json' };

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const isInt = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST만 받아요' }, 405);

  const url = Deno.env.get('SUPABASE_URL')!;
  // 누가 보냈나: 요청의 로그인 토큰으로 사용자 확인 (게스트 = 익명 로그인도 포함)
  const userClient = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return json({ error: '로그인이 필요해요' }, 401);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json({ error: '잘못된 요청' }, 400); }

  const target = config.targetTimeSec[b.route as keyof typeof config.targetTimeSec];
  if (!target) return json({ error: '없는 경로' }, 400);
  if (!config.programs.includes(b.program as string)) return json({ error: '없는 프로그램' }, 400);
  if (!isInt(b.quizTotal, 0, 10000) || !isInt(b.quizCorrect, 0, b.quizTotal as number)) return json({ error: '퀴즈 수가 이상해요' }, 400);
  if (!isInt(b.timeMs, 1, 24 * 3600 * 1000) || !isInt(b.rawTimeMs, 1, 24 * 3600 * 1000)) return json({ error: '시간이 이상해요' }, 400);
  if (b.inputMode !== 'phone' && b.inputMode !== 'keyboard') return json({ error: '조작 방식이 이상해요' }, 400);
  // 구절 회차 (참고·표시용, 예배·세미나 '261202' / 밀크 '1'). 없거나 이상하면 비워 둠
  const verseSet = typeof b.verseSet === 'string' && /^\d{1,6}$/.test(b.verseSet) ? b.verseSet : null;

  // 기록 = 실제 비행 시간 − 정답 보너스 (0 아래로는 안 내려감)
  const expected = Math.max(0, (b.rawTimeMs as number) - (b.quizCorrect as number) * config.correctTimeBonusS * 1000);
  if (Math.abs(expected - (b.timeMs as number)) > config.toleranceMs) return json({ error: '기록 계산이 맞지 않아요' }, 422);
  if ((b.timeMs as number) < target * 1000 * config.minTimeRatio) return json({ error: '비정상적으로 빠른 기록이라 저장하지 않았어요' }, 422);

  // 검증 통과 → service role로 저장 (runs는 클라이언트가 직접 insert 못 함)
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const { data: profile } = await admin.from('profiles').select('plane_model, plane_color, is_guest').eq('id', user.id).single();
  const { data: prevBest } = await admin.from('runs').select('time_ms').eq('user_id', user.id).eq('mode', 'single')
    .eq('route', b.route).eq('program', b.program).order('time_ms').limit(1).maybeSingle();
  const { error } = await admin.from('runs').insert({
    user_id: user.id,
    route: b.route,
    program: b.program,
    time_ms: b.timeMs,
    raw_time_ms: b.rawTimeMs,
    quiz_correct: b.quizCorrect,
    quiz_total: b.quizTotal,
    input_mode: b.inputMode,
    verse_set: verseSet,
    plane_model: profile?.plane_model ?? null,
    plane_color: profile?.plane_color ?? null,
  });
  if (error) return json({ error: '저장 실패: ' + error.message }, 500);

  const isBest = !prevBest || (b.timeMs as number) < prevBest.time_ms;
  // 순위 (게스트는 순위 없음): 나보다 빠른 다른 사용자 최고 기록 수 + 1
  let rank: number | null = null;
  if (!profile?.is_guest) {
    const { data: board } = await userClient.rpc('leaderboard', { p_route: b.route, p_program: b.program, p_limit: config.leaderboardLimit });
    rank = (board as { is_me: boolean; rank: number }[] | null)?.find(r => r.is_me)?.rank ?? null;
  }
  return json({ ok: true, isBest, prevBestMs: prevBest?.time_ms ?? null, rank, guest: !!profile?.is_guest });
});
