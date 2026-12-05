// 폰 쪽 같이 하기 (멀티 명세 4장, 9장): 참가 화면(닉네임) → 로비 화면(자리 색, 비행기 고르기, 영점 맞추고 준비, 나가기)
// controller.html?room=코드&multi=1 로 열렸을 때만 씀. 연결·센서·전체화면은 main.js가 맡고 여기엔 콜백으로 받음
//   prepareDevice() : 전체화면·가로 고정·센서·화면 꺼짐 방지 (버튼을 누른 순간 불러야 함)
//   connect() / disconnect() : PC 방 연결 켜기·끄기
//   send(msg), zero() : 메시지 보내기, 기울기 영점
import { loadIdentity, ensureIdentity, savePlane, forgetIdentity, cleanNickname } from './identity.js';
import { PLANE_MODELS, PLANE_COLORS, normalizeDesign } from '../game/planeDesigns.js';
import { PROTOCOL_VERSION } from '../net/protocol.js';
import { flushPending, myMultiBest } from './records.js';
import airports from '../../config/airports.json';
import gameplay from '../../config/gameplay.json';

const M = gameplay.multi;
const $ = id => document.getElementById(id);
const PROGRAM_NAME = { worship: '예배', seminar: '세미나', milk: '밀크' };
const fmt = ms => { const t = ms / 1000, m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`; };
const esc = t => String(t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function createPhoneLobby({ code, prepareDevice, connect, disconnect, send, zero }) {
  const st = {
    identity: null,      // 이 폰에 저장된 신원 (참가 전에도 있으면 "○○○(으)로 참가")
    joined: false,       // 참가 버튼을 눌러 방에 들어가 있는 중
    welcome: null,       // PC가 준 자리 { slot, color, colorName }
    players: [],         // 로비 상태 (다른 사람 포함)
    plane: normalizeDesign(),
    ready: false,
    lastJoinSent: 0, lastStateSent: 0,
    busy: false,         // 참가 처리 중 (버튼 두 번 누름 방지)
    renaming: false,     // "이름 바꾸기"를 눌렀나
    confirmOther: false, // "다른 사람으로 참가" 두 번 누르기 확인
    course: null,        // PC가 고른 코스 { program, route }
    best: { key: '', text: '' },   // 그 코스의 내 멀티 최고 기록 (명세 5.2: 개인 최고 기록은 각자 폰에)
  };

  // ---------------- 참가 화면 ----------------
  $('joinCode').textContent = code;
  $('joinScreen').classList.add('show');
  $('startScreen').style.display = 'none';
  renderJoin();
  loadIdentity().then(id => { st.identity = id; renderJoin(); }).catch(() => renderJoin());

  function renderJoin(msg = null, bad = false) {
    const id = st.identity;
    const known = !!id && !st.renaming;
    $('joinKnown').style.display = known ? '' : 'none';
    $('joinNew').style.display = known ? 'none' : '';
    if (id) $('joinAsBtn').innerHTML = `<b>${esc(id.nickname)}</b>(으)로 참가`;
    $('otherBtn').textContent = st.confirmOther ? '정말요? 한 번 더 누르면 새 사람으로' : '다른 사람으로 참가';
    $('joinBtn').textContent = st.renaming ? '이 이름으로 참가' : '참가';
    $('renameCancel').style.display = st.renaming ? '' : 'none';
    for (const b of document.querySelectorAll('#joinScreen button')) b.disabled = st.busy;
    if (msg != null) { $('joinMsg').textContent = msg; $('joinMsg').className = bad ? 'bad' : ''; }
  }

  async function join(nickname) {
    if (st.busy) return;
    if (!st.identity && !cleanNickname(nickname)) { renderJoin('닉네임을 입력해 주세요', true); $('nickField').focus(); return; }
    st.busy = true;
    st.confirmOther = false;
    renderJoin('화면 준비 중...');
    try {
      await prepareDevice();   // 버튼을 누른 순간이어야 전체화면·센서 권한이 됨 (가로 고정은 오래 기다리지 않음)
    } catch {}
    try {
      st.identity = await ensureIdentity(nickname, step => renderJoin(step));
    } catch (e) {
      st.busy = false;
      renderJoin(e.message, true);
      return;
    }
    st.busy = false;
    st.renaming = false;
    st.plane = st.identity.plane;
    st.ready = false;
    st.welcome = null;
    st.joined = true;
    $('joinScreen').classList.remove('show');
    renderJoin('');
    connect();
    flushPending();   // 전에 저장 못 한 기록이 있으면 다시 시도 (멀티 명세 12장)
  }

  // 방에서 나와 참가 화면으로 (나가기·꽉 참·방 닫힘 등)
  function backToJoin(msg, bad = false) {
    st.joined = false;
    st.welcome = null;
    st.ready = false;
    disconnect();
    document.body.style.removeProperty('--slot');
    document.body.classList.remove('slotted');
    $('joinScreen').classList.add('show');
    renderJoin(msg, bad);
  }

  $('joinAsBtn').onclick = () => join('');
  $('joinBtn').onclick = () => join($('nickField').value);
  $('nickField').addEventListener('keydown', e => { if (e.key === 'Enter') join($('nickField').value); });
  $('renameBtn').onclick = () => { st.renaming = true; st.confirmOther = false; $('nickField').value = st.identity?.nickname ?? ''; renderJoin(''); $('nickField').focus(); };
  $('renameCancel').onclick = () => { st.renaming = false; renderJoin(''); };
  $('otherBtn').onclick = async () => {
    if (!st.confirmOther) { st.confirmOther = true; renderJoin(); return; }
    st.confirmOther = false;
    st.busy = true;
    renderJoin('...');
    await forgetIdentity().catch(() => {});
    st.identity = null;
    st.busy = false;
    $('nickField').value = '';
    renderJoin('새 사람으로 참가해요. 닉네임을 입력하세요');
  };

  // ---------------- 로비 화면 ----------------
  const modelBtns = PLANE_MODELS.map(m => {
    const b = document.createElement('button');
    b.textContent = m.name;
    b.onclick = () => choosePlane({ model: m.id });
    $('lbModels').appendChild(b);
    return [m.id, b];
  });
  const colorBtns = PLANE_COLORS.map(c => {
    const b = document.createElement('button');
    b.className = 'swatch';
    b.style.background = c.id;
    b.onclick = () => choosePlane({ color: c.id });
    $('lbColors').appendChild(b);
    return [c.id, b];
  });

  let saveTimer = 0;
  function choosePlane(part) {
    st.plane = normalizeDesign(part.model ?? st.plane.model, part.color ?? st.plane.color);
    sendState();
    navigator.vibrate?.(15);
    clearTimeout(saveTimer);   // 여러 번 바꿔도 마지막 것만 저장
    saveTimer = setTimeout(() => st.identity && savePlane(st.identity, st.plane).catch(() => {}), 600);
  }

  $('lbReadyBtn').onclick = () => {
    if (!st.ready) { zero(); navigator.vibrate?.(40); }   // 지금 쥔 자세를 수평 기준으로 → 준비
    st.ready = !st.ready;
    sendState();
  };
  function leaveRoom() {
    // 메시지가 빠질 수 있어서 몇 번 보내고 끊음
    for (const ms of [0, 150, 300]) setTimeout(() => send({ t: 'leave' }), ms);
    setTimeout(() => backToJoin('방에서 나왔어요. 다시 참가할 수 있어요'), 400);
  }
  $('lbLeaveBtn').onclick = leaveRoom;

  function sendJoin() {
    const id = st.identity;
    st.lastJoinSent = performance.now();
    send({ t: 'join', v: PROTOCOL_VERSION, userId: id.userId, nickname: id.nickname, plane: st.plane, ready: st.ready });
  }
  function sendState() {
    if (!st.welcome) return;
    st.lastStateSent = performance.now();
    send({ t: 'plane', model: st.plane.model, color: st.plane.color });
    send({ t: 'ready', ready: st.ready });
  }

  let shownKey = '';
  function renderLobby(connected, phase) {
    const w = st.welcome;
    const others = st.players.filter(p => p.slot !== w?.slot);
    const readyN = st.players.filter(p => p.ready && p.online).length;
    const info = !connected ? '' : !w ? '자리 받는 중...'
      : `참가 ${st.players.length}명 · 준비 ${readyN}명` + (phase === 'course' ? ' · PC에서 코스를 고르는 중' : '') + (st.ready ? ' · PC에서 출발하기를 기다려요' : '');
    // 코스 + 내 멀티 최고 기록 (바뀔 때만 서버에서 읽음)
    const c = st.course, ck = c ? c.route + '.' + c.program : '';
    if (ck !== st.best.key) {
      st.best = { key: ck, text: '' };
      if (c) myMultiBest(c.route, c.program).then(ms => { if (st.best.key === ck) st.best.text = ms ? `내 멀티 최고 ${fmt(ms)}` : '내 멀티 기록 없음'; }).catch(() => {});
    }
    const dname = c && (airports.destinations.find(d => d.id === c.route)?.name ?? c.route);
    const courseText = c ? `코스: ${PROGRAM_NAME[c.program] ?? ''} · 서울 → ${dname}${st.best.text ? ' · ' + st.best.text : ''}` : '';
    const key = [connected, w?.slot, st.identity?.nickname, info, courseText, st.ready, st.plane.model, st.plane.color, others.map(p => p.slot + p.nickname + p.ready + p.online).join()].join('|');
    if (key === shownKey) return;
    shownKey = key;
    $('lbSlot').textContent = w ? `P${w.slot}` : '…';
    $('lbNick').textContent = st.identity?.nickname ?? '';
    if (connected) $('lbInfo').textContent = info;
    $('lbCourse').textContent = courseText;
    $('lbOthers').innerHTML = others.map(p => `<span class="chip" style="--c:${M.slotColors[p.slot - 1]}">P${p.slot} ${esc(p.nickname)}${p.ready ? ' ✔' : ''}${p.online ? '' : ' 📵'}</span>`).join('');
    for (const [id, b] of modelBtns) b.classList.toggle('active', id === st.plane.model);
    for (const [id, b] of colorBtns) b.classList.toggle('active', id === st.plane.color);
    $('lbReadyBtn').innerHTML = st.ready ? '✔ 준비 완료<br><small>누르면 취소</small>' : '영점 맞추고<br>준비<br><small>비행 자세로 쥐고 누르기</small>';
    $('lbReadyBtn').classList.toggle('on', st.ready);
    $('lbReadyBtn').disabled = !w;
  }

  return {
    get joined() { return st.joined; },
    get welcomed() { return !!st.welcome; },
    /** 레이스 도중 나가기 버튼 (main.js) */
    leaveRoom,

    /** 연결이 열린 순간: hello 대신 join */
    onOpen() { st.welcome = null; sendJoin(); },

    /** PC 메시지 중 멀티 것. 처리했으면 true */
    handle(msg) {
      switch (msg.t) {
        case 'welcome': {
          // 처음 자리를 받을 때뿐 아니라, 앞사람이 나가서 한 칸 당겨질 때도 옴 (자리·색만 바뀜)
          const first = !st.welcome;
          if (!first && st.welcome.slot === msg.slot) return true;   // PC가 1초마다 다시 보내는 같은 자리
          st.welcome = { slot: msg.slot, color: msg.color, colorName: msg.colorName };
          document.body.style.setProperty('--slot', msg.color);   // 폰 배경도 자리 색
          document.body.classList.add('slotted');
          if (first) navigator.vibrate?.(60);
          sendState();
          return true;
        }
        case 'lobby':
          if (Array.isArray(msg.players)) st.players = msg.players;
          st.course = msg.course && typeof msg.course === 'object' ? msg.course : null;
          return true;
        case 'full':
          backToJoin(msg.reason === 'started' ? '레이스가 이미 시작됐어요. 다음 판에 참가해 주세요' : `방이 꽉 찼어요 (${M.maxPlayers}명)`, true);
          return true;
        case 'closed':
          backToJoin('PC가 방을 닫았어요', true);
          return true;
        case 'kicked':
          backToJoin('PC에서 자리를 비웠어요. 다시 참가할 수 있어요', true);
          return true;
        case 'replaced':
          backToJoin('같은 사람이 다른 화면에서 들어왔어요', true);
          return true;
        case 'left':
          return true;
        case 'error':
          backToJoin(msg.message ?? '참가하지 못했어요', true);
          return true;
      }
      return false;
    },

    /** 매 프레임 (main.js draw): 다시 보내기 + 화면 */
    draw(connected, phase) {
      // 레이스가 끝나고 로비로 돌아오면 준비가 풀림 (PC도 풀고, 다음 판 전에 영점 다시)
      if (phase === 'lobby' && st.lastPhase && !['lobby', 'course'].includes(st.lastPhase)) { st.ready = false; sendState(); }
      if (phase) st.lastPhase = phase;
      const show = st.joined && (!st.welcome || !phase || phase === 'lobby' || phase === 'course');
      $('lobbyScreen').classList.toggle('show', show);
      if (!st.joined) return;
      const now = performance.now();
      if (connected && !st.welcome && now - st.lastJoinSent > M.resendMs) sendJoin();   // join이 빠졌을 수 있음
      if (connected && st.welcome && now - st.lastStateSent > M.resendMs) sendState();
      if (show) renderLobby(connected, phase);
    },

    /** 연결 상태 글자는 main.js가 씀 (연결 중·오류) */
    setConnText(text) { if (text) $('lbInfo').textContent = text; },
  };
}
