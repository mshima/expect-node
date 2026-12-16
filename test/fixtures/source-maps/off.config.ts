import { defineConfig } from '../../../src/config.ts';

export default defineConfig({ files: ['*.check.ts'], setupFiles: ['templates.mjs'], coverage: { include: ['*.tpl'] } });
