import { timeoutsOf } from '../src/compatibility.ts';
import { describe, expect, it } from '../src/index.ts';

describe('the timeouts of each test and hook', () => {
  it('are the ones of the compatibility by default, none of node:test', () => {
    expect(timeoutsOf('node', undefined)).toEqual({});
    expect(timeoutsOf('vitest', undefined)).toEqual({ test: 5000, hook: 10_000 });
    expect(timeoutsOf('jest', undefined)).toEqual({ test: 5000, hook: 5000 });
    expect(timeoutsOf('mocha', undefined)).toEqual({ test: 2000, hook: 2000 });
  });

  it('are the one of the configuration, 0 for none', () => {
    expect(timeoutsOf('vitest', '20000')).toEqual({ test: 20_000, hook: 20_000 });
    expect(timeoutsOf('node', '0')).toEqual({ test: Infinity, hook: Infinity });
    // Of mocha, as this.timeout() tells it.
    expect(timeoutsOf('mocha', '0')).toEqual({ test: 0, hook: 0 });
  });
});
