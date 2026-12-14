import { defineConfig } from 'vite';
import { textVersionPlugin } from './build/textVersion';

// https://vite.dev/config/
export default defineConfig({
  // Set base path for GitHub Pages project site
  // Repo: creator_portfolio -> https://<user>.github.io/creator_portfolio/
  base: '/creator_portfolio/',
  plugins: [textVersionPlugin()],
});
