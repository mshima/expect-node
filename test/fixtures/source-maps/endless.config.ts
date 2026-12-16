import { defineConfig } from '../../../src/config.ts';

/** A run that does not end by itself, for its signals. */
export default defineConfig({
  files: ['*.check.ts'],
  coverage: { sourceMaps: true },
  setup: () => {
    process.stderr.write('setup\n');
    return new Promise(resolve => setTimeout(resolve, 60_000));
  },
});
