import { readdirSync, statSync } from 'node:fs';
import { defineConfig } from 'vite';

const dataDir = new URL('./public/data/', import.meta.url);
const dataBytes = Object.fromEntries(readdirSync(dataDir).filter((f) => !f.startsWith('.')).map((f) => [f, statSync(new URL(f, dataDir)).size]));

export default defineConfig({
  base: './',
  // 단위 시험은 작은 가짜 자료를 쓰므로 크기를 넣지 않는다
  define: process.env.VITEST ? {} : { __DATA_BYTES__: JSON.stringify(dataBytes) },
  build: {
    target: 'es2022',
    outDir: 'dist',
    chunkSizeWarningLimit: 1800,
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
});
