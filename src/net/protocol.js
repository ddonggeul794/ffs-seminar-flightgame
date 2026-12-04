// 폰↔PC 통신 공통 정의 (명세 6장)
import gameplay from '../../config/gameplay.json';

export const PROTOCOL_VERSION = 1;

// 헷갈리는 글자(0/O, 1/I/L)는 뺀 방 코드 문자
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function makeRoomCode(length = gameplay.net.roomCodeLength) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, b => CODE_CHARS[b % CODE_CHARS.length]).join('');
}

// 사용자가 손으로 친 코드도 받아들이도록 대문자 + 허용 문자만 남김
export function normalizeRoomCode(text) {
  return String(text ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// PeerJS 공용 서버의 ID는 전 세계에서 공유되므로 앞에 이 게임 전용 접두사를 붙임
export function roomPeerId(code) {
  return gameplay.net.peerIdPrefix + code;
}

// 데이터 채널 옵션: JSON 직렬화, 순서 보장 안 함(늦게 온 옛 입력이 새 입력을 막지 않게, seq로 걸러냄)
export const CONNECT_OPTIONS = { serialization: 'json', reliable: false };
