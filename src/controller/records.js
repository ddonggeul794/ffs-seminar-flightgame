// 폰이 자기 기록을 저장 (멀티 명세 9장, 12장, M4)
// PC가 레이스 결과(result: sessionId·slot·timeMs)를 보내면 이 폰의 익명 세션 토큰으로 Edge Function(submit-multi-run)을 부름
// 저장 실패(네트워크 등)면 localStorage에 보관했다가 multiRetryS초마다, 그리고 다음에 열 때 다시 시도
// 서버가 거부한 것(검증 실패)은 다시 보내도 같으므로 버림
import { supabase } from '../supabase/client.js';
import gameplay from '../../config/gameplay.json';

const KEY = 'ffs.multi.pendingRuns';
const RE = gameplay.records;

function loadPending() { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } }
function storePending(list) { localStorage.setItem(KEY, JSON.stringify(list)); }
const same = (a, b) => a.sessionId === b.sessionId && a.slot === b.slot;

/** 결과 하나 맡기기 (도착한 기록만). 이미 맡은 것이면 그대로 */
export function queueResult(r) {
  if (!supabase || r.outcome !== 'landed' || !r.sessionId) return false;
  const list = loadPending();
  if (!list.some(x => same(x, r))) { list.push({ sessionId: r.sessionId, slot: r.slot, timeMs: r.timeMs, route: r.route, program: r.program, at: Date.now() }); storePending(list); }
  return true;
}

/** 저장 결과 (sessionId → { state: saving|done|error, ...서버 응답 }) — 화면 표시용 */
export const saveStatus = new Map();
let busy = false;

/** 맡아 둔 것들 저장 시도. onDone(sessionId, status) */
export async function flushPending(onDone = () => {}) {
  if (!supabase || busy) return;
  const { data } = await supabase.auth.getSession();
  if (!data.session) return;   // 로그인(참가) 전
  busy = true;
  try {
    for (const r of loadPending()) {
      if (Date.now() - r.at > RE.multiSessionMaxAgeH * 3600 * 1000) { drop(r); continue; }
      saveStatus.set(r.sessionId, { state: 'saving' });
      const { data: res, error } = await supabase.functions.invoke('submit-multi-run', { body: { sessionId: r.sessionId, slot: r.slot, timeMs: r.timeMs } });
      let st;
      if (!error) { st = { state: 'done', ...res }; drop(r); }
      else {
        let msg = error.message, status = error.context?.status ?? 0;
        try { msg = (await error.context?.json())?.error ?? msg; } catch {}
        // 4xx(검증 거부·없는 방)는 다시 보내도 같음 → 버림. 그 밖(네트워크·서버 오류)은 다음에 다시
        if (status >= 400 && status < 500) drop(r);
        st = { state: 'error', error: msg, retry: !(status >= 400 && status < 500) };
      }
      saveStatus.set(r.sessionId, st);
      onDone(r.sessionId, st);
    }
  } finally { busy = false; }
}
function drop(r) { storePending(loadPending().filter(x => !same(x, r))); }

export const hasPending = () => loadPending().length > 0;
setInterval(() => { if (hasPending()) flushPending(); }, RE.multiRetryS * 1000);

/** 이 경로·프로그램의 내 멀티 최고 기록 [ms] (없으면 null) */
const bestCache = new Map();
export async function myMultiBest(route, program, fresh = false) {
  if (!supabase) return null;
  const k = route + '.' + program;
  if (!fresh && bestCache.has(k)) return bestCache.get(k);
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return null;
  const { data } = await supabase.from('runs').select('time_ms').eq('user_id', s.session.user.id).eq('mode', 'multi')
    .eq('route', route).eq('program', program).order('time_ms').limit(1).maybeSingle();
  const v = data?.time_ms ?? null;
  bestCache.set(k, v);
  return v;
}
export const forgetBests = () => bestCache.clear();

/** 내 멀티 기록 전체 (최근 순) */
export async function myMultiRuns(limit = 50) {
  if (!supabase) return { error: '오프라인 모드라 기록을 저장하지 않아요' };
  const { data: s } = await supabase.auth.getSession();
  if (!s.session) return { error: '참가하면 내 기록을 볼 수 있어요' };
  const { data, error } = await supabase.from('runs').select('route, program, time_ms, place, quiz_correct, quiz_total, created_at')
    .eq('user_id', s.session.user.id).eq('mode', 'multi').order('created_at', { ascending: false }).limit(limit);
  return error ? { error: error.message } : { rows: data };
}
