import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import type { PluginOption } from 'vite';
import { defineConfig } from 'vitest/config';

// Node 25+ defines its own global `localStorage`/`sessionStorage` (undefined unless
// --localstorage-file is given). Vitest's jsdom environment keeps globals Node already
// has, so tests would see Node's storage instead of jsdom's. Switch Node's off in the
// test workers. Older Node (e.g. 20 in Docker/CI) has no such flag and refuses to start
// with an unknown one, so pass it only when this Node supports it.
const NO_NODE_WEBSTORAGE = '--no-experimental-webstorage';
const testWorkerExecArgv = process.allowedNodeEnvironmentFlags.has(NO_NODE_WEBSTORAGE)
  ? [NO_NODE_WEBSTORAGE]
  : [];

export default defineConfig({
  plugins: [react() as PluginOption],
  resolve: {
    alias: {
      '@ars/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
  preview: { port: 4173 },
  build: { outDir: 'dist', sourcemap: true },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    exclude: ['e2e/**', 'node_modules/**', 'dist/**'],
    // forks is the default pool; threads covers `--pool=threads`. The vm pools run
    // tests in jsdom's own context and are not affected.
    poolOptions: {
      forks: { execArgv: testWorkerExecArgv },
      threads: { execArgv: testWorkerExecArgv },
    },
  },
});
