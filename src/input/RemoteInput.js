// 폰에서 오는 조종 입력 (PC 쪽) 공통 부분: input·answer·restart·ping 메시지 처리, 0.5초 안전장치, 스로틀 0 요청
// 싱글은 PhoneInput(방 + 연결 1개), 멀티는 MultiRoom의 자리마다 하나씩 (연결은 바깥에서 관리하고 send만 넘겨줌)
import { InputSource } from './InputSource.js';
import gameplay from '../../config/gameplay.json';

const P = gameplay.phone;

export class RemoteInput extends InputSource {
  constructor() {
    super();
    this.lastSeq = -1;
    this.lastInputAt = -Infinity;   // 마지막 입력 수신 시각 [ms, performance.now]
    this.everConnected = false;
    this.rtt = null;         // 폰이 잰 왕복 지연 [ms]
    this.sensorOk = true;    // 폰 기울기 센서가 값을 내고 있나
    this.quizAnswerId = null;
    this.throttleResetId = 0;   // 스로틀 0 요청 번호. 폰이 같은 번호를 돌려줄 때까지 스로틀은 0으로 봄
    this.lastResetSentAt = 0;
  }

  /** 하위 클래스가 연결로 보냄 */
  send(msg) {}

  /** 입력이 끊겼다 다시 들어오기 시작할 때 (UI 갱신용) */
  onBecameReady() {}

  /** 새 연결(재접속): 순서 번호를 처음부터 */
  resetSeq() { this.lastSeq = -1; }

  /** 조종·퀴즈 메시지 처리. 처리했으면 true */
  handleMessage(msg) {
    switch (msg.t) {
      case 'input': {
        // 순서 보장이 없는 채널이라 늦게 도착한 옛 입력은 버림 → 항상 가장 최근 seq만 사용
        if (typeof msg.seq !== 'number' || msg.seq <= this.lastSeq) return true;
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
        if (!wasReady) this.onBecameReady();
        return true;
      }
      case 'ping':
        this.send({ t: 'pong', ts: msg.ts });
        return true;
      case 'answer':
        // 어느 문제의 답인지 함께 보관 (늦게 온 지난 문제 답을 걸러내려고)
        if (Number.isInteger(msg.choice)) { this.quizAnswer = msg.choice; this.quizAnswerId = msg.quizId; }
        return true;
      case 'restart':
        this._restart = true;
        return true;
      case 'zero':
        return true;   // 영점은 폰 안에서 처리됨. 알림만 받음
    }
    return false;
  }

  get ready() {
    return performance.now() - this.lastInputAt < P.timeoutMs;
  }

  update() {
    // 안전장치: 0.5초 이상 입력이 없으면 조종 중립
    if (!this.ready) this.neutral();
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
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
