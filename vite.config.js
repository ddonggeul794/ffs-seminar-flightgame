import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import basicSsl from '@vitejs/plugin-basic-ssl';

// base './' : GitHub Pages 하위 경로(/ffs-seminar-flightgame/)에서도 그대로 동작하도록 상대 경로로 빌드
// `npm run dev:phone`(mode=phone)일 때만 자체 서명 HTTPS를 켬 → 같은 와이파이의 폰에서 센서 테스트 가능
export default defineConfig(({ mode }) => ({
  base: './',
  plugins: mode === 'phone' ? [basicSsl()] : [],
  build: {
    chunkSizeWarningLimit: 1000,   // Three.js가 커서 기본 500 kB 경고가 항상 뜸
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        controller: resolve(import.meta.dirname, 'controller.html'),
      },
    },
  },
}));
