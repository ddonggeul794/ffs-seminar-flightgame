// 퀴즈 구절 (명세 7단계, 8장 verses 테이블)
// 게임: 출제 켜진 구절을 읽어 둠 (RLS가 active만 돌려줌. 운영자는 꺼진 것도 오므로 여기서 다시 거름)
// 서버 설정이 없으면(오프라인 모드) 코드에 넣어 둔 예시 구절을 씀
import { supabase } from './client.js';
import { SAMPLE_VERSES } from '../quiz/verses.js';
import { sortSets, defaultSet } from '../quiz/verseSets.js';
import gameplay from '../../config/gameplay.json';

let cache = null;          // 서버에서 읽은 출제 켜짐 구절 (게임용 모양) | null = 아직 안 읽음
let loadError = null;

// DB 줄 → 게임에서 쓰는 모양
const toGame = r => ({ id: r.id, program: r.program, setLabel: r.set_label, setTitle: r.set_title ?? '', reference: r.reference, body: r.body,
  blankWord: r.blank_word, blankWrong: r.blank_wrong, active: r.active });

/** 게임용: 프로그램(+회차)의 출제 켜짐 구절. setLabel을 안 주면 프로그램 전체 */
export function activeVerses(program, setLabel) {
  const list = supabase ? (cache ?? []) : SAMPLE_VERSES;
  return list.filter(v => v.program === program && v.active && (setLabel == null || v.setLabel === setLabel));
}

/** 게임용: 프로그램의 회차 목록 [{ label, title, count, usable }] (표시 순서) */
export function verseSets(program) {
  const all = activeVerses(program);
  return sortSets(program, all.map(v => v.setLabel)).map(label => {
    const inSet = all.filter(v => v.setLabel === label);
    return { label, title: inSet.find(v => v.setTitle)?.setTitle ?? '', count: inSet.length, usable: inSet.length >= gameplay.quiz.minVerses };
  });
}

/** 회차 제목 (모르면 '') — 순위표·HUD 표시용 */
export function verseSetTitle(program, label) {
  return activeVerses(program, label).find(v => v.setTitle)?.setTitle ?? '';
}

/** 게임용: 기본 회차 (예배·세미나 = 오늘 이전 가장 최근 날짜, 밀크 = 1화). 고를 수 있는 회차가 없으면 null */
export function defaultVerseSet(program) {
  return defaultSet(program, verseSets(program).filter(s => s.usable).map(s => s.label));
}
/** 아직 읽는 중인가 / 읽기 실패 문구 */
export const versesLoading = () => !!supabase && cache === null && !loadError;
export const versesError = () => loadError;

/** 게임용 구절 다시 읽기 (로그인할 때, 메뉴를 열 때, 운영자가 고친 뒤) */
export async function loadVerses() {
  if (!supabase) return;
  const { data, error } = await supabase.from('verses').select('*').eq('active', true);
  if (error) { loadError = '구절을 불러오지 못했어요'; return; }
  loadError = null;
  cache = data.map(toGame);
}

// ---- 운영자용 (쓰기는 RLS가 운영자만 허용) ----

/** 모든 구절 (꺼진 것 포함), 프로그램·장절 순 */
export async function fetchAllVerses() {
  const { data, error } = await supabase.from('verses').select('*').order('program').order('set_label').order('created_at');
  if (error) throw new Error('구절 목록을 불러오지 못했어요: ' + error.message);
  return data;
}

const toDb = v => ({
  program: v.program, set_label: v.setLabel, reference: v.reference, body: v.body,
  blank_word: v.blankWord || null, blank_wrong: v.blankWord ? v.blankWrong : null,
});

/** 여러 구절 저장. 같은 프로그램·장절이 있으면 덮어씀 (덮어쓸지는 화면에서 미리 물음) */
export async function saveVerses(list) {
  if (!list.length) return;
  const now = new Date().toISOString();
  const { error } = await supabase.from('verses')
    .upsert(list.map(v => ({ ...toDb(v), updated_at: now })), { onConflict: 'program,set_label,reference' });   // 새 구절은 출제 켜짐(기본값), 덮어쓴 구절은 켜짐/꺼짐 그대로
  if (error) throw new Error(permissionText(error) ?? '저장 실패: ' + error.message);
}

/** 회차 제목 바꾸기: 그 회차의 모든 구절에 같은 제목 ('' = 지움) */
export async function setSetTitle(program, setLabel, title) {
  const { error } = await supabase.from('verses').update({ set_title: title || null }).eq('program', program).eq('set_label', setLabel);
  if (error) {
    if (/set_title/.test(error.message)) throw new Error('DB에 회차 제목 칸이 아직 없어요 — Supabase SQL Editor에서 supabase/migrations/0004_set_titles.sql을 실행해 주세요');
    throw new Error(permissionText(error) ?? '회차 제목 저장 실패: ' + error.message);
  }
}

/** 한 구절 고치기 (patch는 게임 모양 필드 일부 또는 { active }) */
export async function updateVerse(id, patch) {
  const row = { updated_at: new Date().toISOString() };
  if ('active' in patch) row.active = patch.active;
  if ('body' in patch) Object.assign(row, toDb(patch));
  const { data, error } = await supabase.from('verses').update(row).eq('id', id).select('id');
  if (!error && !data?.length) throw new Error('운영자만 구절을 바꿀 수 있어요');   // RLS에 막히면 오류 없이 0줄
  if (error) throw new Error(permissionText(error) ?? (/duplicate key/.test(error.message) ? '같은 회차에 같은 장절이 이미 있어요' : '수정 실패: ' + error.message));
}

export async function deleteVerse(id) {
  const { data, error } = await supabase.from('verses').delete().eq('id', id).select('id');
  if (!error && !data?.length) throw new Error('운영자만 구절을 지울 수 있어요');
  if (error) throw new Error(permissionText(error) ?? '삭제 실패: ' + error.message);
}

/** 여러 구절 한 번에 지우기. 반환: 지운 개수 */
export async function deleteVerses(ids) {
  let n = 0;
  // id 목록이 주소에 들어가서 너무 길어지지 않게 100개씩
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase.from('verses').delete().in('id', ids.slice(i, i + 100)).select('id');
    if (error) throw new Error((permissionText(error) ?? '삭제 실패: ' + error.message) + (n ? ` (${n}개는 이미 지워졌어요)` : ''));
    if (!data?.length) throw new Error('운영자만 구절을 지울 수 있어요');
    n += data.length;
  }
  return n;
}

const permissionText = e => /row-level security|permission denied/i.test(e.message) ? '운영자만 구절을 바꿀 수 있어요' : null;
