import { defineConfig } from 'vite';

// base './' keeps every asset path relative, so the same build works at
// https://labanos.dk/cellar/app/, on GitHub Pages, and inside a Capacitor
// shell (capacitor://localhost) without changes.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});
