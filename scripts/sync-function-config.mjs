// Edge Function(submit-run)이 쓸 설정을 config/에서 복사 (함수는 Deno에서 따로 돌아서 config/를 직접 못 읽음)
// npm run build 전에 자동 실행 (prebuild). 바뀌면 함수를 다시 배포해야 서버에 반영됨
import fs from 'node:fs';

const airports = JSON.parse(fs.readFileSync('config/airports.json', 'utf8'));
const gameplay = JSON.parse(fs.readFileSync('config/gameplay.json', 'utf8'));
const out = {
  _설명: '자동 생성 파일 (scripts/sync-function-config.mjs). 직접 고치지 말고 config/를 고친 뒤 npm run sync:functions',
  targetTimeSec: Object.fromEntries(airports.destinations.map(d => [d.id, d.targetTimeSec])),
  programs: ['worship', 'seminar', 'milk'],
  correctTimeBonusS: gameplay.quiz.correctTimeBonusS,
  ...Object.fromEntries(Object.entries(gameplay.records).filter(([k]) => !k.startsWith('_'))),
};
const text = JSON.stringify(out, null, 2) + '\n';
for (const fn of ['submit-run', 'submit-multi-run']) {   // 두 함수가 같은 설정을 씀
  const path = `supabase/functions/${fn}/config.json`;
  if (!fs.existsSync(path) || fs.readFileSync(path, 'utf8') !== text) {
    fs.writeFileSync(path, text);
    console.log('updated', path, `— 함수를 다시 배포하세요: npx supabase functions deploy ${fn}`);
  }
}
