// 사운드 (8단계): 음원 파일 없이 WebAudio로 합성. 엔진 소리(스로틀·속도), 바람, 효과음
// 브라우저는 사용자가 클릭·키를 누르기 전에는 소리를 못 내게 해서, 첫 입력 때 AudioContext를 만들고 켬
import gameplay from '../../config/gameplay.json';

const S = gameplay.sound;
const MUTE_KEY = 'ffs.muted';

let ctx = null, master = null, fx = null;
let engine = null;   // { osc, osc2, filter, gain, wind, windGain }
let muted = localStorage.getItem(MUTE_KEY) === '1';

function ensure() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : S.masterVolume;
  master.connect(ctx.destination);
  fx = ctx.createGain();
  fx.gain.value = S.effectsVolume;
  fx.connect(master);
  buildEngine();
}
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, ensure, { capture: true });

// 엔진: 톱니파 2개(살짝 어긋나게 → 웅웅거림) + 저역 필터. 바람: 흰 잡음 + 대역 필터
function buildEngine() {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = 400;
  const osc = ctx.createOscillator(), osc2 = ctx.createOscillator();
  osc.type = osc2.type = 'sawtooth';
  osc.connect(filter); osc2.connect(filter);
  filter.connect(gain);
  gain.connect(master);
  osc.start(); osc2.start();

  const wind = ctx.createBufferSource();
  wind.buffer = noiseBuffer(2);
  wind.loop = true;
  const windFilter = ctx.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 800;
  windFilter.Q.value = 0.6;
  const windGain = ctx.createGain();
  windGain.gain.value = 0;
  wind.connect(windFilter); windFilter.connect(windGain); windGain.connect(master);
  wind.start();
  engine = { osc, osc2, filter, gain, windGain, windFilter };
}

function noiseBuffer(sec) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return buf;
}

/**
 * 매 프레임: 엔진·바람 소리 갱신
 * on = 비행 중(메뉴·퀴즈·게임 오버가 아님), throttle 0~1, speedMps, boosted = 부스터가 걸려 있나
 */
export function updateEngine(on, throttle, speedMps, boosted) {
  if (!engine) return;
  const t = ctx.currentTime, k = 0.08;   // 값이 0.08초에 걸쳐 부드럽게 바뀜
  const base = 55 + throttle * 70 + speedMps * 0.6 + (boosted ? 25 : 0);   // 엔진 음높이 [Hz]
  engine.osc.frequency.setTargetAtTime(base, t, k);
  engine.osc2.frequency.setTargetAtTime(base * 1.505, t, k);
  engine.filter.frequency.setTargetAtTime(300 + throttle * 900 + (boosted ? 600 : 0), t, k);
  engine.gain.gain.setTargetAtTime(on ? S.engineVolume * (0.25 + 0.75 * throttle) : 0, t, on ? k : 0.15);
  engine.windGain.gain.setTargetAtTime(on ? S.windVolume * Math.min(1, speedMps / 120) : 0, t, 0.2);
  engine.windFilter.frequency.setTargetAtTime(500 + speedMps * 8, t, 0.2);
}

// 짧은 음 하나: 주파수 f [Hz], 시작 지연 at [s], 길이 dur [s]
function tone(f, at, dur, type = 'sine', vol = 0.5, slideTo = null) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(fx);
  o.start(t); o.stop(t + dur + 0.05);
}

// 잡음 터짐 (폭발·접지): 길이 dur [s], 필터 주파수 freq [Hz]
function noise(at, dur, freq, vol) {
  if (!ctx || muted) return;
  const t = ctx.currentTime + at;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(dur + 0.1);
  const f = ctx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.setValueAtTime(freq, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(60, freq / 8), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f); f.connect(g); g.connect(fx);
  src.start(t); src.stop(t + dur + 0.1);
}

export const sfx = {
  ring()      { tone(880, 0, 0.18, 'triangle', 0.4); tone(1320, 0.07, 0.25, 'triangle', 0.35); },
  correct()   { tone(659, 0, 0.12, 'square', 0.18); tone(880, 0.1, 0.12, 'square', 0.18); tone(1175, 0.2, 0.3, 'square', 0.2); },
  wrong()     { tone(220, 0, 0.25, 'sawtooth', 0.25, 160); tone(150, 0.22, 0.4, 'sawtooth', 0.25, 100); },
  boostOn()   { tone(300, 0, 0.6, 'sawtooth', 0.25, 1200); noise(0, 0.6, 3000, 0.25); },
  slowOn()    { tone(400, 0, 0.7, 'triangle', 0.3, 90); },
  boostEnd()  { tone(700, 0, 0.15, 'sine', 0.2, 400); },
  touchdown() { noise(0, 0.25, 900, 0.5); },
  landed()    { [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.13, i === 3 ? 0.6 : 0.2, 'triangle', 0.35)); },
  crash()     { noise(0, 1.6, 2500, 1); tone(90, 0, 1.2, 'sawtooth', 0.4, 30); },
  stall()     { tone(1000, 0, 0.08, 'square', 0.15); tone(1000, 0.12, 0.08, 'square', 0.15); },
  click()     { tone(1200, 0, 0.04, 'square', 0.08); },
  freeze()    { tone(1800, 0, 0.3, 'sine', 0.25, 2600); tone(2400, 0.08, 0.5, 'sine', 0.2, 3200); noise(0, 0.5, 6000, 0.15); },   // 멀티 얼음
  poke()      { tone(500, 0, 0.12, 'square', 0.2, 900); tone(350, 0.14, 0.5, 'triangle', 0.25, 180); },                       // 멀티 저길보세요
  count(go)   { tone(go ? 1320 : 660, 0, go ? 0.45 : 0.15, 'square', 0.2); },   // 멀티 출발 카운트다운 3·2·1 / 출발!
};

export const isMuted = () => muted;
export function setMuted(m) {
  muted = m;
  localStorage.setItem(MUTE_KEY, m ? '1' : '0');
  if (master) master.gain.setTargetAtTime(m ? 0 : S.masterVolume, ctx.currentTime, 0.05);
}
