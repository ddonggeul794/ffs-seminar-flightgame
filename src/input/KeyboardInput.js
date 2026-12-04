import { InputSource } from './InputSource.js';
import gameplay from '../../config/gameplay.json';

const K = gameplay.keyboard;
const GAME_KEYS = new Set([...K.pitchUp, ...K.pitchDown, ...K.rollLeft, ...K.rollRight,
                           ...K.throttleUp, ...K.throttleDown, 'Space']);

// 키보드 입력: 누르고 있는 키를 매 프레임 roll/pitch/throttle로 바꿈
export class KeyboardInput extends InputSource {
  constructor() {
    super();
    this.keys = new Set();
    this.enabled = false;   // 키보드 모드를 고른 동안만 입력을 받음

    addEventListener('keydown', e => {
      if (!this.enabled) return;
      if (GAME_KEYS.has(e.code)) e.preventDefault();   // 화살표·스페이스로 페이지가 스크롤되지 않게
      if (e.repeat) return;
      this.keys.add(e.code);
      const n = K.quizAnswers.indexOf(e.code);
      if (n >= 0) this.quizAnswer = n;
      if (K.restart.includes(e.code)) this._restart = true;
    });
    addEventListener('keyup', e => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());   // 창을 벗어나면 눌린 키가 남지 않게
  }

  _any(codes) { return codes.some(c => this.keys.has(c)); }

  update(dt) {
    this.roll  = (this._any(K.rollRight) ? 1 : 0) - (this._any(K.rollLeft) ? 1 : 0);
    this.pitch = (this._any(K.pitchUp) ? 1 : 0)   - (this._any(K.pitchDown) ? 1 : 0);
    if (this._any(K.throttleUp))   this.throttle += K.throttleRatePerS * dt;
    if (this._any(K.throttleDown)) this.throttle -= K.throttleRatePerS * dt;
    this.throttle = Math.min(1, Math.max(0, this.throttle));
  }
}
