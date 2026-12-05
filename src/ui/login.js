// 로그인 화면 (명세 7장): [로그인(아이디) | 회원가입(아이디) | 이메일·카카오] + 게스트
import { signInGuest, signInEmail, signUpEmail, signInKakao, signInId, signUpId } from '../supabase/account.js';

export function createLogin() {
  const $ = id => document.getElementById(id);
  const root = $('login'), msg = $('loginMsg');
  let mode = 'in';   // 'in' 로그인 | 'up' 가입

  const say = (text, kind = '') => { msg.textContent = text; msg.className = 'status' + (kind ? ' ' + kind : ''); };
  const busy = on => root.querySelectorAll('button, input').forEach(el => { el.disabled = on; });
  async function run(fn) {
    busy(true);
    say('잠시만요...');
    try { await fn(); } catch (e) { say(e.message, 'bad'); }
    finally { busy(false); }
  }

  // 세 섹션 전환
  for (const t of document.querySelectorAll('#loginTabs [data-sec]')) {
    t.onclick = () => {
      document.querySelectorAll('#loginTabs [data-sec]').forEach(b => b.classList.toggle('active', b === t));
      document.querySelectorAll('.loginSec').forEach(sec => { sec.style.display = sec.dataset.sec === t.dataset.sec ? '' : 'none'; });
      say('');
    };
  }
  $('idLoginForm').onsubmit = e => {
    e.preventDefault();
    run(() => signInId($('idLoginId').value, $('idLoginPw').value));
  };
  $('signupForm').onsubmit = e => {
    e.preventDefault();
    if ($('signupPw').value !== $('signupPw2').value) { say('비밀번호 확인이 달라요', 'bad'); return; }
    run(() => signUpId($('signupId').value, $('signupPw').value, $('signupNick').value.trim()));
  };

  for (const t of document.querySelectorAll('#emailTabs [data-m]')) {
    t.onclick = () => {
      mode = t.dataset.m;
      document.querySelectorAll('#emailTabs [data-m]').forEach(b => b.classList.toggle('active', b === t));
      $('nickInput').style.display = mode === 'up' ? '' : 'none';
      $('nickInput').required = mode === 'up';
      $('pwInput').autocomplete = mode === 'up' ? 'new-password' : 'current-password';
      $('emailBtn').textContent = mode === 'up' ? '가입하기' : '로그인';
      say('');
    };
  }
  $('emailForm').onsubmit = e => {
    e.preventDefault();
    const email = $('emailInput').value.trim(), pw = $('pwInput').value, nick = $('nickInput').value.trim();
    run(async () => {
      if (mode === 'in') await signInEmail(email, pw);
      else if (await signUpEmail(email, pw, nick)) say('가입 완료!', 'ok');
      else say('확인 메일을 보냈어요. 메일의 링크를 누른 뒤 여기서 로그인하세요', 'ok');
    });
  };
  $('kakaoBtn').onclick = () => run(signInKakao);   // 카카오 페이지로 갔다가 돌아오면 자동 로그인
  $('guestBtn').onclick = () => run(signInGuest);

  return {
    show() { root.classList.remove('hidden'); },
    hide() { root.classList.add('hidden'); say(''); },
  };
}
