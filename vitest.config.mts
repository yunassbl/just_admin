import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'jsdom',
    globals: true,
    mockReset: true,
    // Keep a fresh process and environment for each test file.
    pool: 'forks',
    isolate: true,
    sequence: { hooks: 'list' },
  },
});
