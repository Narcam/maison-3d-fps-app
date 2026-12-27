import { defineConfig } from 'vitest/config';
import { localDataPlugin } from './vite-plugins/localDataPlugin.ts';

export default defineConfig(({ command, mode }) => {
  const isProd = command === 'build' || mode === 'production';
  const envBase = process.env.VITE_BASE_PATH?.trim();
  const base = isProd ? (envBase && envBase.length > 0 ? envBase : '/maison-3d-fps-app/') : '/';

  return {
    base,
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
  };
});
