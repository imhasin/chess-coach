import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/webgpu' }] },
  plugins: [react()],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  // The model worker loads the runtime with a dynamic import, which needs module workers.
  worker: { format: 'es' },
});
