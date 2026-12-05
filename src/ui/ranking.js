// 기록 순위 탭 (명세 8장, 11장): 경로 선택 + 프로그램 구분. 사용자당 최고 기록 1개, 게스트 제외. 내 기록 전체 내역
import { destinations, isOpen } from '../game/world.js';
import { fetchLeaderboard, fetchMyRuns } from '../supabase/records.js';
import { setName } from '../quiz/verseSets.js';
import { verseSetTitle } from '../supabase/verses.js';
import { modelName, colorName } from '../game/planeModels.js';

const PROGRAMS = { worship: '예배', seminar: '세미나', milk: '밀크' };

export function createRanking({ fmtTime }) {
  const $ = id => document.getElementById(id);
  const routeSel = $('rankRoute'), body = $('rankBody');
  const state = { route: destinations.find(d => isOpen(d.id))?.id, program: 'seminar', view: 'board' };
  let reqId = 0;

  for (const d of destinations.filter(d => isOpen(d.id))) {
    const o = document.createElement('option');
    o.value = d.id;
    o.textContent = `서울 → ${d.name}`;
    routeSel.appendChild(o);
  }
  routeSel.onchange = () => { state.route = routeSel.value; refresh(); };
  for (const b of document.querySelectorAll('#rankProgram [data-program]')) b.onclick = () => { state.program = b.dataset.program; refresh(); };
  for (const b of document.querySelectorAll('#rankView [data-view]')) b.onclick = () => { state.view = b.dataset.view; refresh(); };

  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const date = iso => new Date(iso).toLocaleDateString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' });
  const routeName = id => destinations.find(d => d.id === id)?.name ?? id;
  // 회차 칸: "1화" + 제목(알면, 길면 잘라서 — 전체는 마우스를 올리면)
  const setText = r => {
    if (!r.verse_set) return '-';
    const t = verseSetTitle(r.program, r.verse_set);
    return setName(r.program, r.verse_set) + (t ? `<br><span class="dim setTitleCell" title="${esc(t)}">${esc(t)}</span>` : '');
  };
  // 비행기 칸: 색 점 + 기체 이름. 목록에 없는 값(옛 기록·이상한 값)은 "기본"
  const planeText = r => {
    const c = colorName(r.plane_color) ? r.plane_color : null;
    return (c ? `<span class="planeDot" style="background:${c}" title="${colorName(c)}"></span>` : '') + (modelName(r.plane_model) ?? '기본');
  };

  async function refresh() {
    routeSel.value = state.route;
    routeSel.style.display = state.view === 'board' ? '' : 'none';
    $('rankProgram').style.display = state.view === 'board' ? '' : 'none';
    document.querySelectorAll('#rankProgram [data-program]').forEach(b => b.classList.toggle('active', b.dataset.program === state.program));
    document.querySelectorAll('#rankView [data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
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
      body.innerHTML = `<table><tr><th>순위</th><th>닉네임</th><th>기록</th><th>퀴즈</th><th>프로그램</th><th>회차</th><th>비행기</th><th>날짜</th></tr>${
        res.rows.map(r => `<tr class="${r.is_me ? 'me' : ''}"><td>${r.rank}</td><td>${esc(r.nickname)}${r.is_me ? ' (나)' : ''}</td>
          <td>${fmtTime(r.time_ms)}</td><td>${r.quiz_correct}/${r.quiz_total}</td><td>${PROGRAMS[r.program]}</td><td>${setText(r)}</td>
          <td>${planeText(r)}</td><td>${date(r.created_at)}</td></tr>`).join('')}</table>`;
    } else {
      body.innerHTML = `<table><tr><th>날짜</th><th>경로</th><th>프로그램</th><th>회차</th><th>기록</th><th>퀴즈</th><th>조작</th></tr>${
        res.rows.map(r => `<tr><td>${date(r.created_at)}</td><td>서울 → ${esc(routeName(r.route))}</td><td>${PROGRAMS[r.program]}</td><td>${setText(r)}</td>
          <td>${fmtTime(r.time_ms)}</td><td>${r.quiz_correct}/${r.quiz_total}</td><td>${r.input_mode === 'phone' ? '📱' : '⌨'}</td></tr>`).join('')}</table>`;
    }
  }

  return {
    /** 탭을 열 때. program: 지금 고른 프로그램으로 맞춤 */
    show(program, route) {
      if (program) state.program = program;
      if (route && isOpen(route)) state.route = route;
      refresh();
    },
  };
}
