import Peer from 'peerjs';
import { InputSource } from './InputSource.js';
import { PROTOCOL_VERSION, makeRoomCode, roomPeerId } from '../net/protocol.js';
import gameplay from '../../config/gameplay.json';

const P = gameplay.phone;

// 폰 입력 (PC 쪽): PC가 방(Peer)을 열고, 폰 controller.html이 접속해 조종값을 보냄 (명세 6장)
// 상태: 'starting'(방 여는 중) | 'waiting'(폰 기다림) | 'connected'(입력 수신 중) | 'lost'(0.5초 이상 끊김) | 'error'
export class PhoneInput extends InputSource {
  constructor() {
    super();
    this.code = null;
    this.peer = null;
    this.conn = null;        // 지금 쓰는 폰 연결 (새 폰이 붙으면 교체)
    this.lastSeq = -1;
    this.lastInputAt = -Infinity;   // 마지막 입력 수신 시각 [ms, performance.now]
    this.everConnected = false;
    this.rtt = null;         // 폰이 잰 왕복 지연 [ms]
    this.sensorOk = true;    // 폰 기울기 센서가 값을 내고 있나
    this.error = '';
    this.throttleResetId = 0;   // 스로틀 0 요청 번호. 폰이 같은 번호를 돌려줄 때까지 스로틀은 0으로 봄
    this.lastResetSentAt = 0;
    this.onChange = () => {};   // 상태가 바뀌면 UI 갱신용
  }

  /** 방을 연다 (처음 한 번). 같은 코드가 이미 쓰이고 있으면 새 코드로 다시 */
  start() {
    if (this.peer) return;
    this._open();
  }

  _open() {
    this.code = makeRoomCode();
    this.error = '';
    const peer = new Peer(roomPeerId(this.code));
    this.peer = peer;

    peer.on('open', () => this.onChange());
    peer.on('connection', conn => this._accept(conn));
    // 시그널링 서버와 끊겨도 이미 연결된 폰은 P2P라 계속 동작. 새 접속을 받으려면 다시 붙음
    peer.on('disconnected', () => { if (!peer.destroyed) setTimeout(() => peer.reconnect(), 1000); });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') {          // 코드가 겹침 → 새 코드
        peer.destroy();
        this.peer = null;
        this._open();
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
    conn.on('open', () => {
      // 새 폰(또는 재접속한 같은 폰)이 오면 이전 연결은 닫고 교체
      if (this.conn && this.conn !== conn) this.conn.close();
      this.conn = conn;
      this.lastSeq = -1;
      this.onChange();
    });
    conn.on('data', msg => this._handle(conn, msg));
    conn.on('close', () => { if (this.conn === conn) { this.conn = null; this.onChange(); } });
    conn.on('error', () => {});
  }

  _handle(conn, msg) {
    if (conn !== this.conn || !msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'hello':
        this.send({ t: 'hello', v: PROTOCOL_VERSION });
        break;
      case 'input': {
        // 순서 보장이 없는 채널이라 늦게 도착한 옛 입력은 버림 → 항상 가장 최근 seq만 사용
        if (typeof msg.seq !== 'number' || msg.seq <= this.lastSeq) return;
        this.lastSeq = msg.seq;
        this.roll     = clamp(+msg.roll || 0, -1, 1);
        this.pitch    = clamp(+msg.pitch || 0, -1, 1);
        if (this.throttleResetId && msg.rid !== this.throttleResetId) {
          // 폰이 아직 스로틀 0 요청을 못 받음 → 옛 스로틀 값으로 출발하지 않게 0으로 보고, 요청을 다시 보냄
          this.throttle = 0;
          if (performance.now() - this.lastResetSentAt > 300) this._sendThrottleReset();
        } else {
          this.throttle = clamp(+msg.throttle || 0, 0, 1);
        }
        if (typeof msg.rtt === 'number') this.rtt = msg.rtt;
        this.sensorOk = msg.sensor !== false;
        const wasReady = this.ready;
        this.lastInputAt = performance.now();
        this.everConnected = true;
        if (!wasReady) this.onChange();
        break;
      }
      case 'ping':
        this.send({ t: 'pong', ts: msg.ts });
        break;
      case 'answer':
        // 어느 문제의 답인지 함께 보관 (늦게 온 지난 문제 답을 걸러내려고)
        if (Number.isInteger(msg.choice)) { this.quizAnswer = msg.choice; this.quizAnswerId = msg.quizId; }
        break;
      case 'restart':
        this._restart = true;
        break;
      case 'zero':
        break;   // 영점은 폰 안에서 처리됨. 알림만 받음
    }
  }

  get ready() {
    return performance.now() - this.lastInputAt < P.timeoutMs;
  }

  get status() {
    if (this.error) return 'error';
    if (!this.peer || !this.peer.open) return 'starting';
    if (this.ready) return 'connected';
    return this.everConnected ? 'lost' : 'waiting';
  }

  update() {
    // 안전장치: 0.5초 이상 입력이 없으면 조종 중립
    if (!this.ready) this.neutral();
  }

  send(msg) {
    if (this.conn && this.conn.open) {
      try { this.conn.send(msg); } catch {}
    }
  }

  notify(msg) { this.send(msg); }

  resetThrottle() {
    this.throttle = 0;
    this.throttleResetId++;
    this._sendThrottleReset();
  }

  _sendThrottleReset() {
    this.lastResetSentAt = performance.now();
    this.send({ t: 'throttleReset', id: this.throttleResetId });
  }

  /** 폰이 접속할 주소: 지금 페이지와 같은 위치의 controller.html */
  controllerUrl() {
    const url = new URL('controller.html', location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', this.code ?? '');
    return url.href;
  }
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
