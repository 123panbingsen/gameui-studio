import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: { '@': resolve(__dirname, 'src') },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    environmentMatchGlobs: [['tests/store.spec.ts', 'jsdom']],
    include: ['tests/**/*.spec.ts'],
  },
});
