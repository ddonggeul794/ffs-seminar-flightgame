// PC = 멀티 방 호스트 (멀티 명세 9·10장, M4): 레이스가 끝나면 방 결과(match_sessions) 한 줄을 저장
// PC의 싱글 로그인과 섞이지 않게 따로 저장하는 익명 세션을 씀 (storageKey가 다름 → 싱글 로그인 화면에 영향 없음)
// 이 세션은 이 PC 브라우저에 남아서, 이 PC에서 한 판들이 모두 같은 호스트로 저장됨 → [멀티플레이 기록]은 "이 PC에서 한 게임"
import { createClient } from '@supabase/supabase-js';
import { supabase } from './client.js';
import { account } from './account.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const hostDb = url && key
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'ffs-multi-host' } })
  : null;

let signing = null;
/** 호스트 익명 세션 (없으면 만듦). 반환: user | null(오프라인) — 실패하면 오류를 던짐 */
async function ensureHost() {
  if (!hostDb) return null;
  const { data } = await hostDb.auth.getSession();
  if (data.session?.user) return data.session.user;
  signing ??= hostDb.auth.signInAnonymously().finally(() => { signing = null; });
  const res = await signing;
  if (res.error) throw new Error(res.error.message);
  return res.data.user;
}

/**
 * 방 결과 저장. m = { route, program, verseSet, startedAt, endedAt (Date), results: [{ slot, user_id, nickname, outcome, time_ms, place, quiz_correct, quiz_total }] }
 * 반환: { id } | { offline: true } | { error }
 */
export async function saveMatch(m) {
  try {
    const host = await ensureHost();
    if (!host) return { offline: true };
    const { data, error } = await hostDb.from('match_sessions').insert({
      host_user_id: host.id, route: m.route, program: m.program, verse_set: m.verseSet ?? null,
      player_count: m.results.length, results: m.results,
      started_at: m.startedAt.toISOString(), ended_at: m.endedAt.toISOString(),
    }).select('id').single();
    if (error) return { error: error.message };
    return { id: data.id };
  } catch (e) {
    return { error: e.message ?? String(e) };
  }
}

/**
 * [멀티플레이 기록]: 최근 방들. 운영자로 로그인한 PC면 모든 방(RLS가 운영자에게 전부 보여 줌), 아니면 이 PC에서 한 방
 * 반환: { rows, all } | { error }
 */
export async function fetchMatches(limit = 50) {
  const all = !!(supabase && account.isAdmin);
  const db = all ? supabase : hostDb;
  if (!db) return { error: '오프라인 모드에서는 멀티플레이 기록을 볼 수 없어요' };
  if (!all) {
    const { data } = await hostDb.auth.getSession();
    if (!data.session) return { rows: [], all };   // 이 PC에서 아직 한 판도 안 함
  }
  const { data, error } = await db.from('match_sessions')
    .select('id, route, program, verse_set, player_count, results, ended_at, created_at')
    .order('created_at', { ascending: false }).limit(limit);
  return error ? { error: error.message } : { rows: data, all };
}

/** 운영자: 방 기록 지우기 (그 방에서 저장된 멀티 runs는 남고 방 연결만 끊김) */
export async function deleteMatch(id) {
  const { data, error } = await supabase.from('match_sessions').delete().eq('id', id).select('id');
  if (error) throw new Error('삭제 실패: ' + error.message);
  if (!data?.length) throw new Error('운영자만 지울 수 있어요');
}
