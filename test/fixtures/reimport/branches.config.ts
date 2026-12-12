import { defineConfig } from '../../../src/config.ts';

export default defineConfig({
  files: ['branches.check.ts', 'loaded.check.ts'],
  coverage: { include: ['load.ts'], exclude: ['*.check.ts'], lines: 100, functions: 100 },
});
