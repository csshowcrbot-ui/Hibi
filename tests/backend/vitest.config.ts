import path from 'node:path';
import { defineConfig } from 'vitest/config';

const rootDir = path.resolve(__dirname, '../..');

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
      '@contracts': path.resolve(rootDir, 'contracts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/backend/**/*.test.ts'],
    globals: false,
    restoreMocks: true,
    clearMocks: true,
  },
});
