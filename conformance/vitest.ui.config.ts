import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/ui/**/*.contract.ts'],
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
