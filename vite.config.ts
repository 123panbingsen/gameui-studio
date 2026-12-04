import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  base: './',
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    rollupOptions: {
      output: {
        manualChunks: {
          core: ['./src/core/index.ts'],
          exporters: ['./src/exporters/index.ts'],
          ui: ['./src/ui/index.ts'],
        },
      },
    },
  },
  server: { port: 8643, strictPort: false },
  test: {
    globals: true,
    environment: 'jsdom',
  },
});
