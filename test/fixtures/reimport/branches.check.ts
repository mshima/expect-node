import { exnode, expect, it } from '../../../src/index.ts';

import { load } from './load.ts';

it('covers the branches of a module by its instances, the one imported again too', async () => {
  expect(load()).toBe(1);
  await exnode.mock(
    './dep.ts',
    {
      dep: () => {
        throw new Error('missing');
      },
    },
    { reimport: true },
  );
  expect((await import('./load.ts')).load).toThrow('no dep: missing');
});
