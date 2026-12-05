import { defineConfig } from 'vite';

export default defineConfig({
  build: {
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
