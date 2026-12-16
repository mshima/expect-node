import { defineConfig } from '../../../src/config.ts';

export default defineConfig({
  files: ['*.check.ts'],
  setupFiles: ['templates.mjs'],
  coverage: { include: ['*.tpl'], sourceMaps: true },
  setup: () => {
    process.stderr.write('setup\n');
  },
});
