import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// https://vite.dev/config/
export default defineConfig({
  // Set base path for GitHub Pages project site
  // Repo: creator_portfolio -> https://<user>.github.io/creator_portfolio/
  base: '/creator_portfolio/',
  build: {
    rollupOptions: {
      // The book site stays at the root; the Signal redesign prototype is served at /signal/.
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        signal: resolve(import.meta.dirname, 'signal/index.html'),
      },
    },
  },
});
