import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { brotliCompressSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';

// Keeping the browser's Host header lets the API recognise the page as same-origin.
const api = { target: `http://127.0.0.1:${process.env.PORT ?? 8787}`, changeOrigin: false };

/** Writes a Brotli copy next to every script and stylesheet, so the server sends about a quarter of the bytes without any work per request. */
const precompress: Plugin = {
  name: 'precompress', apply: 'build',
  closeBundle() {
    const dir = 'dist/web/assets';
    for (const f of readdirSync(dir)) if (/\.(js|css)$/.test(f)) writeFileSync(`${dir}/${f}.br`, brotliCompressSync(readFileSync(`${dir}/${f}`)));
  },
};

export default defineConfig({
  root: 'web',
  plugins: [react(), tailwindcss(), precompress],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: { port: 5173, strictPort: true, proxy: { '/api': api, '/mcp': api } },
});
