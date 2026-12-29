import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';

/** Adds a strict Content-Security-Policy to production builds (dev keeps Vite's HMR inline preamble). */
function productionCsp(): Plugin {
  return {
    name: 'cursorflow-production-csp',
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: [
            "default-src 'self'",
            "script-src 'self'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: cflow:",
            "media-src 'self' blob: data: cflow:",
            "font-src 'self' data:",
            "connect-src 'self' cflow: blob: data:",
            "worker-src 'self' blob:",
            "object-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; '),
        },
        injectTo: 'head-prepend',
      }];
    },
  };
}

export default defineConfig({
  plugins: [react(), productionCsp()],
  base: './',
  server: { port: 5183, strictPort: true },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome128',
    sourcemap: false,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    globals: false,
    testTimeout: 30000,
  },
});
