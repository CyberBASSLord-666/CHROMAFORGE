import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  esbuild: { jsx: 'automatic' },
  build: {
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
