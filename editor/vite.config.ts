import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * The editor talks to `html2lvgl --preview-api` through a same-origin `/api`
 * proxy (no CORS to configure). Point it elsewhere with HTML2LVGL_PREVIEW_URL.
 */
const previewApiUrl: string = process.env.HTML2LVGL_PREVIEW_URL ?? 'http://127.0.0.1:8787';

const apiProxy = {
  '/api': {
    target: previewApiUrl,
    changeOrigin: true,
    rewrite: (path: string): string => path.replace(/^\/api/, ''),
  },
};

// A shell that exports NODE_ENV=development (some environments do) would make `vite build` bundle React's development
// build: about 50% bigger and slower, and it would run effects twice. A build is always a production build.
if (process.argv.includes('build') && process.env['NODE_ENV'] !== undefined && process.env['NODE_ENV'] !== 'production') {
  console.warn(`vite.config.ts: ignoring NODE_ENV=${process.env['NODE_ENV']} for a build; building for production`);
  process.env['NODE_ENV'] = 'production';
}

export default defineConfig({
  // Relative URLs in the built page, so the same `dist/` works from the root of a site or from any sub-path
  // (https://example.com/tools/editor/) without a rebuild.
  base: './',
  plugins: [react(), tailwindcss()],
  server: { proxy: apiProxy, fs: { allow: ['..'] } },
  preview: { proxy: apiProxy },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
