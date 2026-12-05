// 멀티플레이 게임 기록 (2026-12-05 결정: 순위가 아니라 방(한 판) 단위 기록, M4)
// 두 곳에서 씀
//   처음 화면 순위의 [멀티플레이 기록] 탭 (editable: false) — 이 PC에서 한 방들 (운영자로 로그인했으면 모든 방)
//   메인 메뉴 "기록 관리" 탭 (editable: true) — 운영자, 방마다 삭제
import { destinations } from '../game/world.js';
import { fetchMatches, deleteMatch } from '../supabase/host.js';
import { account } from '../supabase/account.js';
import { setName } from '../quiz/verseSets.js';

const PROGRAMS = { worship: '예배', seminar: '세미나', milk: '밀크' };
const OUTCOME = { crash: '💥 게임 오버', timeout: '⏰ 시간 초과', left: '🚪 나감' };

export function createMatchHistory({ root, fmtTime, editable = false }) {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const when = iso => new Date(iso).toLocaleString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const routeName = id => destinations.find(d => d.id === id)?.name ?? id;
  let reqId = 0;

  async function refresh() {
    const my = ++reqId;
    root.innerHTML = '<div class="empty">불러오는 중...</div>';
    const res = await fetchMatches();
    if (my !== reqId) return;
    if (res.error) { root.innerHTML = `<div class="empty">${esc(res.error)}</div>`; return; }
    const note = res.all ? '모든 방' : '이 PC에서 한 방';
    if (!res.rows.length) { root.innerHTML = `<div class="empty">아직 멀티플레이 기록이 없어요 (${note})</div>`; return; }
    const admin = editable && account.isAdmin;
    root.innerHTML = `<div class="mhNote dim">${note} · 최근 ${res.rows.length}판</div>` + res.rows.map(m => `
      <div class="mhMatch">
        <div class="mhHead">
          <b>서울 → ${esc(routeName(m.route))}</b> · ${PROGRAMS[m.program] ?? esc(m.program)}${m.verse_set ? ' ' + esc(setName(m.program, m.verse_set)) : ''}
          · ${m.player_count}명 <span class="dim">${when(m.ended_at ?? m.created_at)}</span>
          ${admin ? `<button class="link danger" data-del-match="${esc(m.id)}">삭제</button>` : ''}
        </div>
        <table>${(m.results ?? []).map(e => `<tr>
          <td class="mhPlace">${e.place ?? '-'}</td>
          <td>P${e.slot} ${esc(e.nickname)}</td>
          <td class="mhTime">${e.outcome === 'landed' && e.time_ms != null ? fmtTime(e.time_ms) : OUTCOME[e.outcome] ?? '-'}</td>
          <td class="dim">퀴즈 ${e.quiz_correct}/${e.quiz_total}</td></tr>`).join('')}</table>
      </div>`).join('');
  }

  if (editable) root.addEventListener('click', async e => {
    const b = e.target.closest('[data-del-match]');
    if (!b) return;
    if (!confirm('이 방 기록을 지울까요? 되돌릴 수 없어요. (각자 폰에 저장된 멀티 기록은 남아요)')) return;
    b.disabled = true;
    try { await deleteMatch(b.dataset.delMatch); refresh(); }
    catch (err) { alert(err.message); b.disabled = false; }
  });

  return { show: refresh };
}
