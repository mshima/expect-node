import { expect, it } from '../../../src/index.ts';

import { load } from './load.ts';

it('loads, in a process of its own', () => {
  expect(load()).toBe(1);
});
