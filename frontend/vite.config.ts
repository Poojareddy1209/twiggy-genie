import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, root, 'VITE_');
  const backend = env.VITE_PROXY_TARGET || 'http://127.0.0.1:4000';
  return {
    root,
    envDir: root,
    plugins: [react(), tailwindcss()],
    server: { host: '127.0.0.1', port: 5173, proxy: { '/api': backend, '/mcp': backend, '/health': backend } },
    build: { outDir: 'dist', emptyOutDir: true },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], css: true }
  };
});
