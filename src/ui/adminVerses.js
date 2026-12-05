// 구절 관리 탭 (명세 9장, 운영자만): 텍스트 업로드 → 미리보기 표(직접 수정) → 저장, 프로그램별 목록 관리
// 이 화면은 사용자가 누를 때만 다시 그림 (주기적으로 다시 그리면 입력 중인 칸이 사라짐)
import { parseVerseText, verseProblem, splitWords, PROGRAM_NAMES, LIMITS } from '../quiz/parseVerses.js';
import { fetchAllVerses, saveVerses, updateVerse, deleteVerse } from '../supabase/verses.js';
import gameplay from '../../config/gameplay.json';

const MIN = gameplay.quiz.minVerses;
const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const progOptions = sel => Object.entries(PROGRAM_NAMES)
  .map(([k, n]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${n}</option>`).join('');

export const SAMPLE_TEXT = `# 세미나
요한복음 3:16 | 하나님께서 세상을 ... 자신의 독생자를 주셨으니 ... | 독생자를 | 천사를, 선지자를, 율법을
로마서 8:28 | 또 우리가 알거니와 ...

# 밀크
시편 23:1 | 주는 나의 목자시니 내게 부족함이 없으리로다`;

/** onChanged: 구절이 바뀐 뒤 (게임용 구절 다시 읽기) */
export function createAdminVerses({ onChanged }) {
  const $ = id => document.getElementById(id);
  const textEl = $('vText'), previewEl = $('vPreview'), listEl = $('vList'), msgEl = $('vMsg');
  let all = [];                 // 서버의 모든 구절 (DB 모양)
  let preview = null;           // { rows: [{ program, reference, body, blankWord, blankWrong, overwrite }], errors }
  let listProgram = 'seminar';
  let editingId = null;

  const say = (t, cls = '') => { msgEl.textContent = t; msgEl.className = 'status ' + cls; };
  const existing = (program, reference) => all.find(v => v.program === program && v.reference === reference);

  // ---------------- 업로드 ----------------
  $('vFile').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 1024 * 1024) { say('파일이 너무 커요 (1MB까지)', 'bad'); return; }
    textEl.value = await f.text();
    say(`"${f.name}"을 불러왔어요. 미리보기를 누르세요`);
  };
  $('vSample').onclick = () => { if (!textEl.value.trim() || confirm('입력 칸을 예시로 바꿀까요?')) textEl.value = SAMPLE_TEXT; };
  $('vParse').onclick = () => {
    const { rows, errors } = parseVerseText(textEl.value);
    preview = { rows: rows.map(r => ({ ...r, overwrite: false })), errors };
    renderPreview();
    say(rows.length || errors.length ? '' : '입력된 구절이 없어요', rows.length || errors.length ? '' : 'bad');
  };

  // 표 안에서 같은 프로그램·장절이 위에 또 있나
  const dupAbove = r => { const i = preview.rows.indexOf(r); return preview.rows.slice(0, i).some(o => o.program === r.program && o.reference === r.reference && r.reference); };
  function rowState(r) {
    const problem = verseProblem(r) ?? (dupAbove(r) ? '같은 장절이 표 위쪽에 또 있어요' : null);
    if (problem) return { cls: 'err', html: `❌ ${esc(problem)}`, ok: false };
    if (existing(r.program, r.reference)) {
      return { cls: 'dup', ok: r.overwrite,
        html: `<label>⚠ 이미 있음<br><input type="checkbox" data-k="overwrite"${r.overwrite ? ' checked' : ''}> 덮어쓰기</label>` };
    }
    return { cls: 'new', html: '✔ 새 구절', ok: true };
  }

  function renderPreview() {
    if (!preview) { previewEl.innerHTML = ''; return; }
    const { rows, errors } = preview;
    let html = '';
    if (errors.length) {
      html += `<div class="vErrors"><b>형식이 맞지 않아 표에 못 넣은 줄 ${errors.length}개</b> (위 입력 칸에서 고쳐 다시 미리보기 하거나, 표에서 "+ 줄 추가"로 직접 넣으세요)<ul>${
        errors.map(e => `<li><b>${e.line}번째 줄</b>: ${esc(e.reason)}<br><span class="dim">${esc(e.text.slice(0, 80))}</span></li>`).join('')}</ul></div>`;
    }
    html += `<table class="vTable"><tr><th>상태</th><th>프로그램</th><th>장절</th><th>본문</th><th>빈칸 단어</th><th>빈칸 오답 (쉼표로 3개)</th><th></th></tr>${
      rows.map((r, i) => {
        const st = rowState(r);
        return `<tr data-i="${i}" class="${st.cls}">
          <td class="st">${st.html}</td>
          <td><select data-k="program">${progOptions(r.program)}</select></td>
          <td><input data-k="reference" value="${esc(r.reference)}" maxlength="${LIMITS.referenceMax}"></td>
          <td><textarea data-k="body" rows="2" maxlength="${LIMITS.bodyMax}">${esc(r.body)}</textarea></td>
          <td><input data-k="blankWord" value="${esc(r.blankWord)}" maxlength="${LIMITS.wordMax}"></td>
          <td><input data-k="blankWrong" value="${esc((r.blankWrong ?? []).join(', '))}"></td>
          <td><button class="link" data-del="${i}" title="이 줄 빼기">✕</button></td></tr>`;
      }).join('')}</table>
      <div class="row"><button id="vAddRow" class="btn secondary">+ 줄 추가</button>
      <button id="vSave" class="btn go"></button><button id="vCancel" class="btn secondary">미리보기 닫기</button></div>`;
    previewEl.innerHTML = html;
    updateSaveButton();
  }

  // 표의 칸을 고치면 그 줄 상태만 다시 계산 (표 전체를 다시 그리면 입력 중인 칸의 커서가 사라짐)
  previewEl.addEventListener('input', e => {
    const tr = e.target.closest('tr[data-i]'), k = e.target.dataset.k;
    if (!tr || !k) return;
    const r = preview.rows[+tr.dataset.i];
    if (k === 'overwrite') r.overwrite = e.target.checked;
    else if (k === 'blankWrong') { const w = splitWords(e.target.value); r.blankWrong = w.length ? w : null; }
    else if (k === 'blankWord') r.blankWord = e.target.value.trim() || null;
    else r[k] = k === 'reference' ? e.target.value.trim().replace(/\s+/g, ' ') : e.target.value.trim();
    if (k !== 'overwrite') r.overwrite = false;
    // 상태 칸만 다시 (중복 여부는 다른 줄에도 영향). 입력 칸은 그대로 둬서 커서 유지
    for (const row of previewEl.querySelectorAll('tr[data-i]')) {
      const st = rowState(preview.rows[+row.dataset.i]);
      if (row.className !== st.cls) row.className = st.cls;
      const cell = row.querySelector('.st');
      if (row !== tr || k !== 'overwrite') if (cell.innerHTML !== st.html) cell.innerHTML = st.html;
    }
    updateSaveButton();
  });
  previewEl.addEventListener('click', async e => {
    if (e.target.dataset.del != null) { preview.rows.splice(+e.target.dataset.del, 1); renderPreview(); return; }
    if (e.target.id === 'vAddRow') {
      preview.rows.push({ program: preview.rows.at(-1)?.program ?? listProgram, reference: '', body: '', blankWord: null, blankWrong: null, overwrite: false });
      renderPreview();
      previewEl.querySelector('tr[data-i]:last-child input[data-k=reference]')?.focus();
      return;
    }
    if (e.target.id === 'vCancel') { preview = null; renderPreview(); say(''); return; }
    if (e.target.id === 'vSave') await save();
  });

  // 같은 프로그램·장절이 표 안에서 두 번 나오면 뒤엣것은 저장하지 않음
  function savable() {
    const list = preview.rows.filter(r => rowState(r).ok);
    return { list, skipped: preview.rows.length - list.length };
  }
  function updateSaveButton() {
    const b = $('vSave');
    if (!b) return;
    const { list, skipped } = savable();
    const over = list.filter(r => existing(r.program, r.reference)).length;
    b.textContent = `저장 (새 구절 ${list.length - over}개${over ? ` · 덮어쓰기 ${over}개` : ''})` + (skipped ? ` · ${skipped}줄은 저장 안 함` : '');
    b.disabled = !list.length;
  }
  async function save() {
    const { list } = savable();
    if (!list.length) return;
    $('vSave').disabled = true;
    say('저장 중...');
    try {
      await saveVerses(list);
      say(`${list.length}개 저장했어요`, 'ok');
      preview = null;
      textEl.value = '';
      renderPreview();
      listProgram = list[0].program;
      await refreshList();
      onChanged();
    } catch (err) {
      say(err.message, 'bad');
      updateSaveButton();
    }
  }

  // ---------------- 목록 ----------------
  for (const b of document.querySelectorAll('#vProgTabs [data-program]')) {
    b.onclick = () => { listProgram = b.dataset.program; editingId = null; renderList(); };
  }

  async function refreshList() {
    listEl.innerHTML = '<div class="empty">불러오는 중...</div>';
    try { all = await fetchAllVerses(); }
    catch (err) { listEl.innerHTML = `<div class="empty">${esc(err.message)}</div>`; return; }
    renderList();
    if (preview) renderPreview();   // "이미 있음" 표시를 새 목록 기준으로
  }

  function renderList() {
    for (const b of document.querySelectorAll('#vProgTabs [data-program]')) {
      const p = b.dataset.program;
      const on = all.filter(v => v.program === p && v.active).length, total = all.filter(v => v.program === p).length;
      b.classList.toggle('active', p === listProgram);
      b.textContent = `${PROGRAM_NAMES[p]} ${on}/${total}`;
    }
    const rows = all.filter(v => v.program === listProgram);
    const on = rows.filter(v => v.active).length;
    let html = on < MIN
      ? `<div class="vWarn">출제 켜진 구절이 ${on}개라 <b>${PROGRAM_NAMES[listProgram]}</b>는 코스 선택에서 고를 수 없어요 (${MIN}개 이상 필요)</div>` : '';
    if (!rows.length) { listEl.innerHTML = html + '<div class="empty">아직 구절이 없어요. 위에서 올려 주세요</div>'; return; }
    html += `<table class="vTable"><tr><th>출제</th><th>장절</th><th>본문</th><th>빈칸</th><th></th></tr>${rows.map(v => v.id === editingId ? editRow(v) : viewRow(v)).join('')}</table>`;
    listEl.innerHTML = html;
  }
  const viewRow = v => `<tr data-id="${v.id}" class="${v.active ? '' : 'off'}">
    <td><input type="checkbox" data-act="toggle"${v.active ? ' checked' : ''} title="출제 켜기/끄기"></td>
    <td>${esc(v.reference)}</td><td class="body">${esc(v.body)}</td>
    <td>${v.blank_word ? `${esc(v.blank_word)}<br><span class="dim">✕ ${esc(v.blank_wrong?.join(', '))}</span>` : '<span class="dim">-</span>'}</td>
    <td class="acts"><button class="link" data-act="edit">고치기</button> <button class="link danger" data-act="del">삭제</button></td></tr>`;
  const editRow = v => `<tr data-id="${v.id}" class="editing">
    <td><select data-k="program">${progOptions(v.program)}</select></td>
    <td><input data-k="reference" value="${esc(v.reference)}" maxlength="${LIMITS.referenceMax}"></td>
    <td><textarea data-k="body" rows="3" maxlength="${LIMITS.bodyMax}">${esc(v.body)}</textarea></td>
    <td><input data-k="blankWord" value="${esc(v.blank_word)}" placeholder="빈칸 단어" maxlength="${LIMITS.wordMax}">
        <input data-k="blankWrong" value="${esc(v.blank_wrong?.join(', '))}" placeholder="오답1, 오답2, 오답3"></td>
    <td class="acts"><button class="link" data-act="saveEdit">저장</button> <button class="link" data-act="cancelEdit">취소</button></td></tr>`;

  listEl.addEventListener('click', async e => {
    const act = e.target.dataset.act, tr = e.target.closest('tr[data-id]');
    if (!act || !tr) return;
    const v = all.find(x => x.id === tr.dataset.id);
    try {
      if (act === 'toggle') {
        await updateVerse(v.id, { active: e.target.checked });
        v.active = e.target.checked;
        renderList(); onChanged();
      } else if (act === 'edit') { editingId = v.id; renderList(); }
      else if (act === 'cancelEdit') { editingId = null; renderList(); }
      else if (act === 'del') {
        if (!confirm(`"${v.reference}" 구절을 지울까요?\n(이미 남은 기록의 퀴즈 점수는 그대로예요)`)) return;
        await deleteVerse(v.id);
        all = all.filter(x => x !== v);
        renderList(); onChanged();
        say(`"${v.reference}"를 지웠어요`, 'ok');
      } else if (act === 'saveEdit') {
        const get = k => tr.querySelector(`[data-k=${k}]`).value.trim();
        const w = splitWords(get('blankWrong'));
        const patch = { program: get('program'), reference: get('reference').replace(/\s+/g, ' '), body: get('body'),
          blankWord: get('blankWord') || null, blankWrong: w.length ? w : null };
        const problem = verseProblem(patch);
        if (problem) { say(problem, 'bad'); return; }
        const dup = all.find(x => x.id !== v.id && x.program === patch.program && x.reference === patch.reference);
        if (dup) { say(`${PROGRAM_NAMES[patch.program]}에 "${patch.reference}"가 이미 있어요`, 'bad'); return; }
        await updateVerse(v.id, patch);
        editingId = null;
        say('고쳤어요', 'ok');
        listProgram = patch.program;
        await refreshList(); onChanged();
      }
    } catch (err) {
      say(err.message, 'bad');
      if (act === 'toggle') e.target.checked = !e.target.checked;
    }
  });

  return {
    /** 탭을 열 때 */
    show() { refreshList(); },
  };
}
