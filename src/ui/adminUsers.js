// 운영자 "계정 관리" 탭 (2026-12-06 사용자 요청): 아이디 찾아 주기 + 비밀번호 새로 정해 주기
// 실제 작업은 Edge Function admin-users가 함 (운영자 확인, service role은 서버에만)
import { supabase } from '../supabase/client.js';

const KIND = { id: '🆔 아이디', email: '✉ 이메일', kakao: '💬 카카오', guest: '👤 게스트', other: '기타' };

async function call(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* 본문 없음 */ }
    throw new Error(msg);
  }
  return data;
}

export function createAdminUsers({ root }) {
  const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const day = iso => iso ? new Date(iso).toLocaleDateString('ko-KR', { year: '2-digit', month: 'numeric', day: 'numeric' }) : '-';
  root.innerHTML = `
    <div class="note">운영자 전용 — 닉네임이나 아이디로 찾아요. 원래 비밀번호는 누구도 볼 수 없어서, <b>새 비밀번호를 정해 주고</b> 본인에게 알려 주세요. 게스트·카카오 계정은 비밀번호가 없어요.</div>
    <div class="row auRow"><input id="auQuery" placeholder="닉네임 또는 아이디 (비우면 최근 로그인 순)"><button id="auFind" class="btn secondary">찾기</button></div>
    <div id="auMsg" class="status"></div>
    <div id="auList"></div>`;
  const $ = id => root.querySelector('#' + id);
  const say = (t, cls = '') => { $('auMsg').textContent = t; $('auMsg').className = 'status ' + cls; };
  let rows = [];

  async function find() {
    say('찾는 중...');
    try { rows = (await call({ action: 'list', query: $('auQuery').value })).rows; }
    catch (e) { say(e.message, 'bad'); $('auList').innerHTML = ''; return; }
    say(rows.length ? `${rows.length}명${rows.length === 50 ? ' (50명까지만 보여요)' : ''}` : '맞는 계정이 없어요');
    $('auList').innerHTML = rows.length ? `<table class="auTable">
      <tr><th>닉네임</th><th>가입 방식</th><th>아이디 / 이메일</th><th>가입</th><th>마지막 로그인</th><th></th></tr>
      ${rows.map((r, i) => `<tr>
        <td>${esc(r.nickname)}${r.role === 'admin' ? ' <span class="dim">(운영자)</span>' : ''}</td>
        <td>${KIND[r.kind] ?? r.kind}</td>
        <td><b>${esc(r.loginId) || '<span class="dim">-</span>'}</b></td>
        <td>${day(r.createdAt)}</td><td>${day(r.lastSignIn)}</td>
        <td>${r.canSetPassword ? `<button class="link" data-pw="${i}">비번 새로 정하기</button>` : ''}</td>
      </tr>`).join('')}</table>` : '';
  }

  root.addEventListener('click', async e => {
    const i = e.target.dataset?.pw;
    if (i === undefined) return;
    const r = rows[+i];
    const pw = prompt(`${r.nickname} (${r.loginId})의 새 비밀번호 (6자 이상)`)?.trim();
    if (!pw) return;
    if (pw.length < 6) { say('비밀번호는 6자 이상이어야 해요', 'bad'); return; }
    say('바꾸는 중...');
    try { await call({ action: 'setPassword', userId: r.id, password: pw }); say(`✅ ${r.nickname}님 비밀번호를 바꿨어요. 아이디 "${r.loginId}", 새 비밀번호를 본인에게 알려 주세요.`, 'ok'); }
    catch (err) { say(err.message, 'bad'); }
  });
  $('auFind').onclick = find;
  $('auQuery').onkeydown = e => { if (e.key === 'Enter') find(); };

  let loaded = false;
  return { show() { if (!loaded) { loaded = true; find(); } } };
}
