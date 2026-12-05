// 기록 순위 (명세 8장, 11장): 경로 선택 + 프로그램 구분. 사용자당 최고 기록 1개, 게스트 제외. 내 기록 전체 내역
// 두 곳에서 씀 (2026-12-05 사용자 요청)
//   처음 화면 "순위" (editable: false) — 보기만. 로그인했으면 내 기록 전체도
//   메인 메뉴 "기록 관리" 탭 (editable: true) — 운영자만 보이는 탭. 줄마다 삭제
import { destinations, isOpen } from '../game/world.js';
import { fetchLeaderboard, fetchMyRuns, deleteRun } from '../supabase/records.js';
import { account } from '../supabase/account.js';
import { setName } from '../quiz/verseSets.js';
import { verseSetTitle } from '../supabase/verses.js';

const PROGRAMS = { worship: '예배', seminar: '세미나', milk: '밀크' };

export function createRanking({ fmtTime, root, editable = false, showMine = true }) {
  root.innerHTML = `
    <div class="rankControls">
      <select class="rankRoute"></select>
      <div class="tabs rankProgram">
        <button data-program="worship">예배</button>
        <button data-program="seminar">세미나</button>
        <button data-program="milk">밀크</button>
      </div>
    </div>
    ${showMine ? `<div class="tabs small rankView">
      <button data-view="board" class="active">순위</button>
      <button data-view="mine">내 기록 전체</button>
    </div>` : ''}
    <div class="rankBody"></div>`;
  const q = sel => root.querySelector(sel), qa = sel => root.querySelectorAll(sel);
  const routeSel = q('.rankRoute'), body = q('.rankBody');
  const state = { route: destinations.find(d => isOpen(d.id))?.id, program: 'seminar', view: 'board' };
  let reqId = 0;

  for (const d of destinations.filter(d => isOpen(d.id))) {
    const o = document.createElement('option');
    o.value = d.id;
    o.textContent = `서울 → ${d.name}`;
    routeSel.appendChild(o);
  }
  routeSel.onchange = () => { state.route = routeSel.value; refresh(); };
  for (const b of qa('.rankProgram [data-program]')) b.onclick = () => { state.program = b.dataset.program; refresh(); };
  for (const b of qa('.rankView [data-view]')) b.onclick = () => { state.view = b.dataset.view; refresh(); };

  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const date = iso => new Date(iso).toLocaleDateString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' });
  const routeName = id => destinations.find(d => d.id === id)?.name ?? id;
  // 회차 칸: "1화" + 제목(알면, 길면 잘라서 — 전체는 마우스를 올리면)
  const setText = r => {
    if (!r.verse_set) return '-';
    const t = verseSetTitle(r.program, r.verse_set);
    return setName(r.program, r.verse_set) + (t ? `<br><span class="dim setTitleCell" title="${esc(t)}">${esc(t)}</span>` : '');
  };

  async function refresh() {
    routeSel.value = state.route;
    routeSel.style.display = state.view === 'board' ? '' : 'none';
    q('.rankProgram').style.display = state.view === 'board' ? '' : 'none';
    qa('.rankProgram [data-program]').forEach(b => b.classList.toggle('active', b.dataset.program === state.program));
    qa('.rankView [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
    const my = ++reqId;
    body.innerHTML = '<div class="empty">불러오는 중...</div>';
    const res = state.view === 'board' ? await fetchLeaderboard(state.route, state.program) : await fetchMyRuns();
    if (my !== reqId) return;   // 그 사이 다른 걸 골랐음
    if (res.error) { body.innerHTML = `<div class="empty">${esc(res.error)}</div>`; return; }
    if (!res.rows.length) {
      body.innerHTML = `<div class="empty">${state.view === 'board' ? '아직 기록이 없어요. 첫 기록의 주인공이 되어 보세요!' : '아직 착륙 기록이 없어요'}</div>`;
      return;
    }
    if (state.view === 'board') {
      // 기록 관리 탭에서 운영자만 줄마다 "삭제" (서버도 RLS로 운영자만 허용). 옛 순위 함수(run_id 없음)면 버튼 안 보임
      const admin = editable && account.isAdmin && res.rows.some(r => r.run_id);
      body.innerHTML = `<table><tr><th>순위</th><th>닉네임</th><th>기록</th><th>퀴즈</th><th>프로그램</th><th>회차</th><th>날짜</th>${admin ? '<th></th>' : ''}</tr>${
        res.rows.map(r => `<tr class="${r.is_me ? 'me' : ''}"><td>${r.rank}</td><td>${esc(r.nickname)}${r.is_me ? ' (나)' : ''}</td>
          <td>${fmtTime(r.time_ms)}</td><td>${r.quiz_correct}/${r.quiz_total}</td><td>${PROGRAMS[r.program]}</td><td>${setText(r)}</td>
          <td>${date(r.created_at)}</td>${admin ? `<td><button class="link danger" data-del-run="${esc(r.run_id)}" data-who="${esc(r.nickname)}" data-time="${fmtTime(r.time_ms)}">삭제</button></td>` : ''}</tr>`).join('')}</table>`;
    } else {
      body.innerHTML = `<table><tr><th>날짜</th><th>경로</th><th>프로그램</th><th>회차</th><th>기록</th><th>퀴즈</th><th>조작</th></tr>${
        res.rows.map(r => `<tr><td>${date(r.created_at)}</td><td>서울 → ${esc(routeName(r.route))}</td><td>${PROGRAMS[r.program]}</td><td>${setText(r)}</td>
          <td>${fmtTime(r.time_ms)}</td><td>${r.quiz_correct}/${r.quiz_total}</td><td>${r.input_mode === 'phone' ? '📱' : '⌨'}</td></tr>`).join('')}</table>`;
    }
  }

  if (editable) body.addEventListener('click', async e => {
    const b = e.target.closest('[data-del-run]');
    if (!b) return;
    const route = destinations.find(d => d.id === state.route)?.name ?? state.route;
    if (!confirm(`${b.dataset.who}님의 기록 ${b.dataset.time} (서울 → ${route}, ${PROGRAMS[state.program]})을 지울까요?
되돌릴 수 없어요. 이 사람의 다음으로 빠른 기록이 있으면 그 기록이 순위에 올라와요.`)) return;
    b.disabled = true;
    try { await deleteRun(b.dataset.delRun); refresh(); }
    catch (err) { alert(err.message); b.disabled = false; }
  });

  return {
    /** 열 때. program·route: 지금 고른 것으로 맞춤 */
    show(program, route) {
      if (program) state.program = program;
      if (route && isOpen(route)) state.route = route;
      refresh();
    },
  };
}
