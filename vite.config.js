import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

const mp = JSON.parse(
  readFileSync(new URL('./node_modules/@mediapipe/tasks-vision/package.json', import.meta.url), 'utf8')
);

export default defineConfig({
  define: { __MP_VERSION__: JSON.stringify(mp.version) },
  build: { target: 'es2020', chunkSizeWarningLimit: 1500 },
});
