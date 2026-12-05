import Peer from 'peerjs';
import { RemoteInput } from './RemoteInput.js';
import { PROTOCOL_VERSION, makeRoomCode, roomPeerId } from '../net/protocol.js';
import gameplay from '../../config/gameplay.json';

// 폰 입력 (PC 쪽): PC가 방(Peer)을 열고, 폰 controller.html이 접속해 조종값을 보냄 (명세 6장)
// 상태: 'starting'(방 여는 중) | 'waiting'(폰 기다림) | 'connected'(입력 수신 중) | 'lost'(0.5초 이상 끊김) | 'error'
export class PhoneInput extends RemoteInput {
  constructor() {
    super();
    this.code = null;
    this.peer = null;
    this.conn = null;        // 지금 쓰는 폰 연결 (새 폰이 붙으면 교체)
    this.error = '';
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
      this.resetSeq();
      this.onChange();
    });
    conn.on('data', msg => this._handle(conn, msg));
    conn.on('close', () => { if (this.conn === conn) { this.conn = null; this.onChange(); } });
    conn.on('error', () => {});
  }

  _handle(conn, msg) {
    if (conn !== this.conn || !msg || typeof msg !== 'object') return;
    if (msg.t === 'hello') this.send({ t: 'hello', v: PROTOCOL_VERSION });
    else this.handleMessage(msg);   // input·ping·answer·restart·zero (RemoteInput)
  }

  onBecameReady() { this.onChange(); }

  get status() {
    if (this.error) return 'error';
    if (!this.peer || !this.peer.open) return 'starting';
    if (this.ready) return 'connected';
    return this.everConnected ? 'lost' : 'waiting';
  }

  send(msg) {
    if (this.conn && this.conn.open) {
      try { this.conn.send(msg); } catch {}
    }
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

