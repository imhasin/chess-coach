import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { coachApi, configFromEnv } from './server/coachApi';

export default defineConfig(({ mode }) => ({
  base: './',
  resolve: { alias: [{ find: /^onnxruntime-web$/, replacement: 'onnxruntime-web/wasm' }] },
  plugins: [react(), {
    name: 'coach-api',
    configureServer(server) {
      const api = coachApi(configFromEnv({ ...process.env, ...loadEnv(mode, process.cwd(), '') }));
      server.middlewares.use(async (req, res, next) => { if (!(await api(req, res))) next(); });
    },
  }],
  optimizeDeps: { exclude: ['onnxruntime-web'] },
}));
