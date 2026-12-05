// 멀티플레이 방 (PC 쪽, 멀티 명세 4장·11장): PeerJS 방 하나에 폰 연결을 최대 4개 받아 P1~P4 자리에 앉힘
// - 들어온 순서대로 빈 자리(P1→P4)
// - 로비에서는 빈칸이 없음 (2026-12-05 사용자 요청): "나가기", 연결 끊김(연결 닫힘 또는 offlineAfterMs 동안 메시지 없음) 모두
//   그 자리가 빠지고 뒷사람들이 한 칸씩 앞으로 (P1이 빠지면 P2→P1, P3→P2 …). 당겨진 폰에는 새 자리로 welcome을 다시 보냄
//   끊겼던 폰이 다시 들어오면 맨 뒤 빈자리 (닉네임·비행기는 폰에 저장돼 있어 그대로)
// - 레이스가 시작된 뒤(locked)에는 자리 = 활주로·화면 칸이라 당기지 않음: 끊긴 자리는 "연결 끊김"으로 지키고, 같은 userId가 돌아오면 그 자리
// - 자리마다 조종 입력(RemoteInput)이 하나씩 있음 (M2부터 비행에 씀)
// - 채널이 reliable:false라 로비 상태(lobby·state)는 주기적으로 다시 보내고, 폰도 plane·ready를 주기적으로 다시 보냄
import Peer from 'peerjs';
import { RemoteInput } from '../input/RemoteInput.js';
import { PROTOCOL_VERSION, makeRoomCode, roomPeerId } from './protocol.js';
import { normalizeDesign } from '../game/planeDesigns.js';
import gameplay from '../../config/gameplay.json';

const M = gameplay.multi;

/** 자리 하나의 조종 입력. send는 그 자리의 지금 연결로 */
class SlotInput extends RemoteInput {
  constructor(slot) { super(); this.slot = slot; }
  send(msg) { sendTo(this.slot.conn, msg); }
}

function sendTo(conn, msg) {
  if (conn && conn.open) { try { conn.send(msg); } catch {} }
}

function blankSlot(n) {
  const slot = {
    slot: n, color: M.slotColors[n - 1], colorName: M.slotNames[n - 1],
    userId: null, nickname: '', plane: normalizeDesign(), ready: false,
    conn: null, lastMsgAt: -Infinity,
  };
  slot.input = new SlotInput(slot);
  return slot;
}

const cleanNick = s => String(s ?? '').trim().slice(0, M.nicknameMaxLen);

export class MultiRoom {
  constructor() {
    this.code = null;
    this.peer = null;
    this.error = '';
    this.phase = 'lobby';      // 폰에 알리는 단계: lobby | course(PC가 코스 고르는 중) | race(레이스 중엔 race.js가 사람마다 보냄)
    this.course = null;        // PC가 고른 코스 { program, route } — 폰이 내 멀티 최고 기록을 보여 줌 (명세 5.2)
    this.locked = false;       // 레이스가 시작되면 true → 새 폰은 받지 않음 ("다음 판에 참가")
    this.slots = Array.from({ length: M.maxPlayers }, (_, i) => blankSlot(i + 1));
    this.onChange = () => {};  // 자리·연결 상태가 바뀌면 (PC 로비 화면 갱신)
    this.onLeaveRace = slotNo => {};   // 레이스 중 폰이 "나가기"를 누름 (race.js가 그 사람을 나감 처리)
    this.onRaceMessage = (slotNo, msg) => {};   // 레이스 중 폰 메시지: useItem(아이템 사용)·spectate(관전) (race.js)
    this._timer = 0;
  }

  get isOpen() { return !!this.peer; }
  get ready() { return !!this.peer?.open; }

  /** 방 열기 (같이 하기를 고른 순간) */
  open() {
    if (this.peer) return;
    this._openPeer();
    this._timer = setInterval(() => this._tick(), M.resendMs);
  }

  /** 방 닫기 (혼자 하기로 돌아감): 모든 폰에 알리고 끊음 */
  close() {
    clearInterval(this._timer);
    for (const s of this.slots) sendTo(s.conn, { t: 'closed' });
    const peer = this.peer;
    this.peer = null;
    this.code = null;
    this.slots = Array.from({ length: M.maxPlayers }, (_, i) => blankSlot(i + 1));
    setTimeout(() => peer?.destroy(), 200);   // closed가 나갈 시간을 조금 줌
    this.onChange();
  }

  _openPeer() {
    this.code = makeRoomCode();
    this.error = '';
    const peer = new Peer(roomPeerId(this.code));
    this.peer = peer;
    peer.on('open', () => this.onChange());
    peer.on('connection', conn => this._accept(conn));
    peer.on('disconnected', () => { if (!peer.destroyed && this.peer === peer) setTimeout(() => peer.reconnect(), 1000); });
    peer.on('error', err => {
      if (this.peer !== peer) return;
      if (err.type === 'unavailable-id') {          // 코드가 겹침 → 새 코드
        peer.destroy();
        this._openPeer();
      } else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        this.error = '연결 서버에 접속하지 못했습니다. 인터넷 연결을 확인하세요';
      } else if (err.type !== 'peer-unavailable') {
        this.error = `연결 오류: ${err.type}`;
      }
      this.onChange();
    });
    this.onChange();
  }

  _accept(conn) {
    conn.on('data', msg => this._handle(conn, msg));
    conn.on('close', () => {
      const s = this.slotOfConn(conn);
      if (!s) return;
      if (this.locked) { s.conn = null; this.onChange(); }   // 레이스 중: 자리는 그대로 (재접속 대기)
      else this._free(s, false);                             // 로비: 자리를 빼고 뒷사람을 당김
    });
    conn.on('error', () => {});
  }

  slotOfConn(conn) { return this.slots.find(s => s.conn === conn) ?? null; }

  /** 사람이 앉아 있는 자리들 (연결이 끊긴 자리 포함) */
  get players() { return this.slots.filter(s => s.userId); }

  /** 지금 폰이 붙어 있나 (offlineAfterMs 안에 메시지가 왔나) */
  isOnline(s) { return !!(s.conn?.open && performance.now() - s.lastMsgAt < M.offlineAfterMs); }

  _handle(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    const s = this.slotOfConn(conn);
    if (msg.t === 'ping') { sendTo(conn, { t: 'pong', ts: msg.ts }); if (s) s.lastMsgAt = performance.now(); return; }
    if (msg.t === 'hello') { sendTo(conn, { t: 'hello', v: PROTOCOL_VERSION, multi: true }); return; }   // 싱글용 화면으로 코드를 친 폰 → 멀티 화면으로 바꾸라고
    if (msg.t === 'join') { this._join(conn, msg); return; }
    if (!s) return;   // 자리를 받기 전 메시지는 무시
    s.lastMsgAt = performance.now();
    switch (msg.t) {
      case 'plane': {
        const d = normalizeDesign(msg.model, msg.color);
        if (d.model !== s.plane.model || d.color !== s.plane.color) { s.plane = d; this._changed(); }
        break;
      }
      case 'ready':
        if (s.ready !== !!msg.ready) { s.ready = !!msg.ready; this._changed(); }
        break;
      case 'useItem':
      case 'spectate':
      case 'saved':
        if (this.locked) this.onRaceMessage(s.slot, msg);
        break;
      case 'leave':
        sendTo(conn, { t: 'left' });
        if (this.locked) this.onLeaveRace(s.slot);   // 레이스 중: 그 사람만 끝, 자리는 비움 (끝나고 로비에서 당겨짐)
        this._free(s, false);
        break;
      default:
        s.input.handleMessage(msg);   // input·answer·restart·zero
    }
  }

  _join(conn, msg) {
    const userId = typeof msg.userId === 'string' ? msg.userId.slice(0, 64) : '';
    const nickname = cleanNick(msg.nickname);
    if (!userId || !nickname) { sendTo(conn, { t: 'error', message: '참가 정보가 잘못됐어요' }); return; }

    let s = this.slots.find(x => x.userId === userId);   // 재접속: 원래 자리
    if (!s) {
      const cur = this.slotOfConn(conn);
      if (cur) this._free(cur, false);                  // 같은 연결에서 다른 사람으로 들어옴
      if (this.locked) { sendTo(conn, { t: 'full', reason: 'started' }); return; }
      s = this.slots.find(x => !x.userId);
      if (!s) { sendTo(conn, { t: 'full', reason: 'full' }); return; }
      s.userId = userId;
      s.ready = false;
    }
    if (s.conn && s.conn !== conn) { sendTo(s.conn, { t: 'replaced' }); s.conn.close(); }   // 같은 사람이 다른 탭·폰으로 다시 들어옴
    s.conn = conn;
    s.nickname = nickname;
    if (msg.plane) s.plane = normalizeDesign(msg.plane.model, msg.plane.color);
    if (typeof msg.ready === 'boolean') s.ready = msg.ready;
    s.lastMsgAt = performance.now();
    s.input.resetSeq();
    sendTo(conn, { t: 'welcome', slot: s.slot, color: s.color, colorName: s.colorName });
    this._changed();
  }

  /** 자리 비우기. notify = 폰에도 알림 (PC에서 비우기를 누른 경우) */
  _free(s, notify = true) {
    if (notify) sendTo(s.conn, { t: 'kicked' });
    Object.assign(s, blankSlot(s.slot));   // 자리 객체는 그대로 두고 내용만 처음으로 (입력도 새것)
    s.input.slot = s;
    this._compact();
    this._changed();
  }

  /**
   * 로비에서 빈칸 없애기: 앉아 있는 사람들을 순서 그대로 P1부터 다시 앉힘. 자리 번호·색은 칸에 붙어 있고 사람이 옮겨 감
   * 레이스가 시작된 뒤(locked)에는 자리 = 활주로·화면 칸이라 당기지 않음
   */
  _compact() {
    if (this.locked) return;
    const people = this.slots.filter(s => s.userId).map(s => ({
      from: s.slot, userId: s.userId, nickname: s.nickname, plane: s.plane, ready: s.ready, conn: s.conn, lastMsgAt: s.lastMsgAt, input: s.input,
    }));
    this.slots.forEach((s, i) => {
      const p = people[i];
      if (!p) { if (s.userId) Object.assign(s, blankSlot(s.slot)); s.input.slot = s; return; }
      const { from, ...data } = p;
      Object.assign(s, data);
      s.input.slot = s;
      if (from !== s.slot) sendTo(s.conn, { t: 'welcome', slot: s.slot, color: s.color, colorName: s.colorName });   // 폰 화면의 자리·색 바꾸기
    });
  }

  /** PC 마우스로 자리 비우기 (끊긴 채 돌아오지 않는 사람) */
  kick(slotNo) {
    const s = this.slots[slotNo - 1];
    if (s?.userId) this._free(s);
  }

  /** 로비 상태 (폰에 보내는 것과 같은 모양) */
  lobbyState() {
    return this.slots.filter(s => s.userId).map(s => ({
      slot: s.slot, nickname: s.nickname, ready: s.ready, online: this.isOnline(s), model: s.plane.model, color: s.plane.color,
    }));
  }

  /** 코스가 바뀜 (폰에 알림) */
  setCourse(course) {
    if (this.course && course && this.course.program === course.program && this.course.route === course.route) return;
    this.course = course;
    this._broadcastLobby();
  }

  /** 로비 ↔ 코스 고르기 (폰 화면 글자만 바뀜) */
  setPhase(phase) {
    if (this.locked || this.phase === phase) return;
    this.phase = phase;
    this._tick();
  }

  /** 출발: 자리를 잠금 (새 폰은 "다음 판에", 끊겨도 자리 유지·당기지 않음) */
  startRace() {
    this.locked = true;
    this.phase = 'race';
    this._changed();
  }

  /**
   * 레이스 끝 → 로비: 준비는 풀림 (다음 판 전에 영점 다시). 레이스 중 끊긴 사람은 다음 _tick에서 빠지고 당겨짐
   * keepReady = "한 판 더" (바로 코스 고르기로, 같은 사람이 준비된 채로)
   */
  endRace({ keepReady = false } = {}) {
    this.locked = false;
    this.phase = keepReady ? 'course' : 'lobby';
    if (!keepReady) for (const s of this.slots) s.ready = false;
    this._compact();
    this._tick();
  }

  /** 2명 이상이고 모두 준비 (연결도 살아 있음) */
  get allReady() {
    const ps = this.players;
    return ps.length >= M.minPlayers && ps.every(s => s.ready && this.isOnline(s));
  }

  _changed() {
    this._broadcastLobby();
    this.onChange();
  }

  _broadcastLobby() {
    const msg = { t: 'lobby', players: this.lobbyState(), course: this.course };
    for (const s of this.slots) sendTo(s.conn, msg);
  }

  // 주기적으로: 로비 상태·단계 다시 보내기 (메시지가 빠질 수 있음), 끊김 표시 갱신
  _tick() {
    // 로비: 연결이 닫히지 않았어도 offlineAfterMs 동안 아무 메시지가 없으면 끊긴 것으로 보고 자리를 뺌
    if (!this.locked) {
      for (const s of this.slots) {
        if (s.userId && !this.isOnline(s)) { const c = s.conn; this._free(s, false); c?.close(); }
      }
    }
    this._broadcastLobby();
    for (const s of this.slots) {
      if (!s.conn) continue;
      sendTo(s.conn, { t: 'welcome', slot: s.slot, color: s.color, colorName: s.colorName });   // 자리 당기기 welcome이 빠졌을 수 있음
      if (this.phase !== 'race') sendTo(s.conn, { t: 'state', phase: this.phase });
    }
    this.onChange();
  }

  /** 폰이 접속할 주소: controller.html?room=코드&multi=1 */
  controllerUrl() {
    const url = new URL('controller.html', location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', this.code ?? '');
    url.searchParams.set('multi', '1');
    return url.href;
  }
}
