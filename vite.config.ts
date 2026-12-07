import { defineConfig } from 'vite'

// Relative base so the built site works from any path (e.g. GitHub Pages
// project sites served under /<repo>/).
export default defineConfig({
  base: './',
})
