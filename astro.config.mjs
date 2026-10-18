import { defineConfig } from 'astro/config';

// Static site rebuilt daily by GitHub Actions (spec §3). Nothing is inlined: the CSP allows only
// same-origin scripts and styles (spec §9), so every script and stylesheet must be a file.
export default defineConfig({
  site: 'https://taksapp.ee',
  output: 'static',
  trailingSlash: 'always',
  build: {
    format: 'directory',
    inlineStylesheets: 'never',
  },
  vite: {
    build: { assetsInlineLimit: 0 },
    worker: { format: 'es' },
  },
  devToolbar: { enabled: false },
});
