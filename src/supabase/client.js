// Supabase 클라이언트. 주소·키는 빌드 때 환경 변수로 받음 (.env.local 또는 GitHub Actions 변수)
//   VITE_SUPABASE_URL      https://<ref>.supabase.co
//   VITE_SUPABASE_ANON_KEY 공개용 키 (anon 또는 publishable). 공개돼도 되는 키이고, 데이터는 RLS로 보호됨
// 설정이 없으면 null → 게임은 "오프라인 모드"(기록은 이 브라우저에만)로 동작
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const supabase = url && key
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;
