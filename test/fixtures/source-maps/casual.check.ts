import { expect, it } from '../../../src/index.ts';

const { default: greeting } = (await import(new URL('greeting.tpl', import.meta.url).href)) as {
  default: (options: { formal: boolean; loud: boolean }) => string;
};

it('greets, casual', () => {
  expect(greeting({ formal: false, loud: false })).toBe('Hello hey name');
  // The source maps are of the coverage alone: the test processes do not get the option of node.
  expect(process.sourceMapsEnabled).toBe(false);
});
