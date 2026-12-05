// 기록 저장·조회 (명세 8장). 서버가 없으면(오프라인 모드) 이 브라우저 localStorage만 씀
import { supabase } from './client.js';
import { account } from './account.js';
import gameplay from '../../config/gameplay.json';

const localKey = (dest, program) => `ffs.best.${dest}.${program}`;
const bests = new Map();   // "dest.program" → 내 최고 기록 [ms] (서버에서 읽어 둔 것)

export const online = () => !!(supabase && account.user);

/** 내 최고 기록 [ms] (없으면 null) */
export function getBest(dest, program) {
  if (online()) return bests.get(dest + '.' + program) ?? null;
  return Number(localStorage.getItem(localKey(dest, program))) || null;
}

/** 로그인할 때·기록 저장 뒤 서버에서 내 최고 기록들을 다시 읽음 */
export async function loadMyBests() {
  bests.clear();
  if (!online()) return;
  const { data } = await supabase.rpc('my_bests');
  for (const r of data ?? []) bests.set(r.route + '.' + r.program, r.time_ms);
}

/**
 * 착륙 기록 저장. run 정보: { route, program, verseSet, timeMs, rawTimeMs, quizCorrect, quizTotal, inputMode }
 * 반환: { ok, isBest, prevBestMs, rank, guest, offline?, error? }
 */
export async function saveRun(r) {
  if (!online()) {
    // 오프라인 모드: 이 브라우저에만
    const prev = getBest(r.route, r.program);
    const isBest = !prev || r.timeMs < prev;
    if (isBest) localStorage.setItem(localKey(r.route, r.program), String(Math.round(r.timeMs)));
    return { ok: true, isBest, prevBestMs: prev, rank: null, offline: true };
  }
  const prev = getBest(r.route, r.program);
  const { data, error } = await supabase.functions.invoke('submit-run', {
    body: { ...r, timeMs: Math.round(r.timeMs), rawTimeMs: Math.round(r.rawTimeMs) },
  });
  if (error) {
    // 함수가 돌려준 오류 문구가 있으면 그것을 보여 줌
    let msg = error.message;
    try { msg = (await error.context?.json())?.error ?? msg; } catch {}
    return { ok: false, error: msg, prevBestMs: prev };
  }
  if (data.isBest) bests.set(r.route + '.' + r.program, Math.round(r.timeMs));
  return data;
}

/** 순위표 (게스트 제외, 사용자당 최고 1개) */
export async function fetchLeaderboard(route, program) {
  if (!supabase) return { error: '오프라인 모드에서는 순위를 볼 수 없어요' };
  const { data, error } = await supabase.rpc('leaderboard', { p_route: route, p_program: program, p_limit: gameplay.records.leaderboardLimit });
  return error ? { error: error.message } : { rows: data };
}

/** 운영자: 기록 하나 지우기 (RLS가 운영자만 허용 — 막히면 오류 없이 0줄) */
export async function deleteRun(runId) {
  const { data, error } = await supabase.from('runs').delete().eq('id', runId).select('id');
  if (error) throw new Error('기록 삭제 실패: ' + error.message);
  if (!data?.length) throw new Error('운영자만 기록을 지울 수 있어요');
  await loadMyBests();   // 내 기록을 지웠으면 최고 기록 표시도 바뀜
}

/** 내 기록 전체 내역 (최근 순) */
export async function fetchMyRuns(limit = 100) {
  if (!online()) return { error: '로그인하면 내 기록을 볼 수 있어요' };
  const { data, error } = await supabase.from('runs')
    .select('route, program, verse_set, time_ms, raw_time_ms, quiz_correct, quiz_total, input_mode, created_at')
    .eq('user_id', account.user.id).order('created_at', { ascending: false }).limit(limit);
  return error ? { error: error.message } : { rows: data };
}
