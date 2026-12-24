import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    license: { fileName: 'THIRD-PARTY-LICENSES.txt' },
    rollupOptions: {
      output: {
        // Keep OpenLayers in its own chunk so map data and app changes do not invalidate it.
        manualChunks(id) {
          if (id.includes('/node_modules/ol/') || id.includes('/node_modules/.pnpm/ol@')) return 'openlayers';
        },
      },
    },
  },
});
