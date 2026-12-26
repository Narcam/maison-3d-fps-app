import { defineConfig } from 'vitest/config';
import { localDataPlugin } from './vite-plugins/localDataPlugin.ts';

export default defineConfig({
  plugins: [localDataPlugin()],
  server: {
    port: 5176,
    strictPort: true,
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-three': ['three'],
          'vendor-zod': ['zod'],
          'vendor-rapier': ['@dimforge/rapier3d-compat'],
        },
      },
    },
  },
  test: {
    environment: 'node',
    testTimeout: 15000,
  },
});
