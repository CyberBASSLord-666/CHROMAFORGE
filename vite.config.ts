import { defineConfig } from 'vite';
import { directIconImports } from './scripts/icon-imports.mjs';
export default defineConfig({
  plugins: [directIconImports()],
  base: './',
  esbuild: { jsx: 'automatic' },
  build: {
    // The supported manifest lets local checks measure the complete static import graph.
    manifest: true,
    assetsInlineLimit: 0,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Keep the original sound data independently cacheable across interface updates.
          if (/\/src\/model\/banks\/(families|articulations|electric|keyboards|ensemble|motion|playingStyles|voicing|expansionTrims|trims|strings)\.ts$/.test(id)) return 'factory-voices';
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react-runtime';
        },
      },
    },
  },
  server: { allowedHosts: true },
});
