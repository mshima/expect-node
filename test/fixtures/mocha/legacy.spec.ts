import { expect, it } from '../../../src/index.ts';

it('has the this of mocha', function () {
  // The one of mocha by default.
  expect(this.timeout()).toBe(2000);
});
