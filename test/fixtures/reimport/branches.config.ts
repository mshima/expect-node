import { defineConfig } from '../../../src/config.ts';

export default defineConfig({
  files: ['branches.check.ts'],
  coverage: { include: ['load.ts'], exclude: ['*.check.ts'], lines: 100, branches: 100, functions: 100 },
});
