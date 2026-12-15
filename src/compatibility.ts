/**
 * The compatibility of the tests (see config.ts), which the bin gives to the test files (see env.ts): the format of
 * their timeouts, of node:test by default, else of Vitest, Jest or mocha; the `this` of mocha with mocha.
 */
import { ENV } from './env.ts';

export type Compatibility = 'node' | 'vitest' | 'jest' | 'mocha';

export const COMPATIBILITY = (process.env[ENV.compatibility] ?? 'node') as Compatibility;

type Timeouts = { test?: number; hook?: number };
/** The timeouts of each test and hook by default, the ones of each compatibility: none of node:test, its Infinity. */
const DEFAULT_TIMEOUTS: Record<Compatibility, Timeouts> = {
  node: {},
  vitest: { test: 5000, hook: 10_000 },
  jest: { test: 5000, hook: 5000 },
  mocha: { test: 2000, hook: 2000 },
};

/**
 * The timeouts of each test and hook but their own: the one of the configuration, 0 for none (Infinity for node:test,
 * which times out at once by 0), else the ones of the compatibility by default.
 */
export const timeoutsOf = (compatibility: Compatibility, configured: string | undefined): Timeouts => {
  if (configured === undefined) return DEFAULT_TIMEOUTS[compatibility];
  const timeout = Number(configured) || (compatibility === 'mocha' ? 0 : Infinity);
  return { test: timeout, hook: timeout };
};

/**
 * The timeouts of each test and hook of these tests but their own: given to them by expect-node, not to node:test, which
 * on node 22 times out a whole test file with the one of the configuration.
 */
export const TIMEOUTS = timeoutsOf(COMPATIBILITY, process.env[ENV.timeout]);

/** The own timeout of a test, a suite or a hook: 0 none with Vitest, as given else. */
export const ownTimeout = (timeout: number | undefined) => (timeout === 0 && COMPATIBILITY === 'vitest' ? Infinity : timeout);

/** Where a timeout is given: before the function (`{ timeout }`) or after it (a number, or `{ timeout }` of a hook). */
export type Format = 'options before' | 'number after' | 'options after';
type Of = 'test' | 'suite' | 'hook';

/** The formats of a timeout of each compatibility; mocha gives its timeouts by `this.timeout(ms)`. */
const FORMATS: Record<Compatibility, Record<Of, Format[]>> = {
  node: { test: ['options before'], suite: ['options before'], hook: ['options after'] },
  vitest: { test: ['options before', 'number after'], suite: ['options before', 'number after'], hook: ['number after'] },
  jest: { test: ['number after'], suite: [], hook: ['number after'] },
  mocha: { test: [], suite: [], hook: [] },
};
const TOLD: Record<Format, string> = {
  'options before': '{ timeout } before its function',
  'number after': 'a number after its function',
  'options after': '{ timeout } after its function',
};

/**
 * Fails a timeout given in a format of another compatibility than the one of the tests: never ignored, which a
 * migration would not see.
 */
export const checkTimeout = (of: Of, format: Format): void => {
  if (FORMATS[COMPATIBILITY][of].includes(format)) return;
  const others = (Object.keys(FORMATS) as Compatibility[]).filter(compatibility => FORMATS[compatibility][of].includes(format));
  const takes = COMPATIBILITY === 'mocha' ? ['this.timeout(ms)'] : FORMATS[COMPATIBILITY][of].map(own => TOLD[own]);
  throw new TypeError(
    `The timeout of a ${of} as ${TOLD[format]} is not of the compatibility ${COMPATIBILITY}, which takes ` +
      `${takes.join(' or ') || 'none'}; it is of ${others.join(' and ')} (compatibility in the configuration).`,
  );
};
