import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';

// The app's version (package.json) goes to the API as X-App-Version, so a feature
// flag can require a minimum version (matters once old app-store builds are around).
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// base './' keeps every asset path relative, so the same build works at
// https://labanos.dk/cellar/app/, on GitHub Pages, and inside a Capacitor
// shell (capacitor://localhost) without changes.
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version) },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2020' },
});
