# expect-node

node:test with the expect and mock API of Jest and Vitest, like [esmocha](https://github.com/mshima/esmocha) gives it
over mocha. The runner, the timeouts and the coverage are node's: the coverage of the code a test runs in a subprocess
or a worker thread counts too, and TypeScript runs as node strips it, without a transform between the tests and the
code. The assertions are the `expect` of Jest, the mock functions `jest-mock`.

node:test does not support threads: it runs each test file in a process of its own, or all of them in one, never in a
worker thread nor in a process reused. On a large code, each test file importing it again makes node:test slower than
mocha `--parallel`; expect-node adds the workers it lacks, processes reused like the ones of mocha, as fast as esmocha
(see Workers).

```ts
import { beforeAll, describe, expect, exnode, it } from 'expect-node';

describe('a module', () => {
  it('works', () => {
    expect({ a: 1, b: [1, 2] }).toMatchObject({ b: expect.arrayContaining([2]) });
  });
});
```

## Install

```sh
npm install --save-dev expect-node
```

It installs no dependencies: the expect of Jest, jest-mock and pretty-format are bundled in it, their types too (their
licenses in `dist/THIRD-PARTY-LICENSES.md`).

## Pure node

The tests run the code as it runs in production: node strips the types of TypeScript in place, without a transform, a
bundler or source maps between the tests and the code.

- The resolution is node's: the `exports` of the packages, the module hooks (`module.registerHooks`), ESM and CommonJS
  behave as when the code runs. A link error only node gives fails the test too, like a module importing a name another
  one does not export, which a transform may let through.
- The runner, its parallelism, the timeouts and the coverage are node's: expect-node depends on `expect` and `jest-mock`
  only, and on the packages of `expect` its snapshots print and diff with (`pretty-format`, `jest-diff`,
  `jest-matcher-utils`): no Babel, no transform.

## Workers

Each test file runs in a process of its own, which imports again the modules of the code it tests. With `workers` in the
configuration (`workers: true` for as many as the cores, see The bin) or `--workers <n>` (`0` for none), they run by
that many processes reused, like mocha `--parallel`: each runs a test file after the other, in a suite named by its path
(its tests, suites and hooks of expect-node; the ones of `node:test` itself next to it), and imports the modules of the
code once for them, which is several times faster when the test files import a large code. A test file starts after the
previous one ended, its module mocks and its spies cleaned up after it, and the hooks of the setup files are of each
test file; what else it changes in a module or a global stays for the next one, as with mocha. The reporters, the
summary and the coverage stay the ones of node:test.

With `durations: true` in the configuration (or the path of another file), the longest test files run first, by their
durations in `.expect-node.durations.json`, a file of the project kept by git like the snapshots: a long test file
starting last would end the run alone. So do the workers, and the processes of the test files without them, which
node:test starts in the order it is given. A test file of no duration, new, runs first. A run of the whole suite writes
the file when it is not there, and only reads it else, a run of test files given only ordering them by it: the order is the same in every run, in CI too, and a run leaves git clean;
removed, the next run writes it again. A duration of a run of workers counts the import of the modules of its test file,
which a process of its own does too, but not its start.

node:test has no such pool: `node --test` runs a test file by a process of its own (`--test-isolation=process`, its
default, `--test-concurrency` of them at once), or all of them in one process (`--test-isolation=none`), and has no
isolation by threads.

| node:test                      | What it does                         | What it lacks                                                                                                                                                               |
| ------------------------------ | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--test-isolation=process`     | A process per test file, in parallel | Each imports the modules of the code again                                                                                                                                  |
| `--test-isolation=none`        | Every test file in one process       | One core; it imports every test file before running any, so a module mock of one is seen by the ones before it, and a root hook runs once for all, not after each test file |
| `--test-shard=<index>/<total>` | A share of the test files, by a run  | Meant for several CI machines: each run has its own report and coverage                                                                                                     |

The workers are made of what node:test has: node:test runs them as ordinary test processes (`--test-isolation=process`),
each its first test file, then the next ones of a queue the bin serves by a socket, each in a suite of its own once the
previous one ended. So the reporters and the summary stay node's.

On a suite of 312 test files and about 15,000 tests of a large code, the run took 66s by esmocha, 99s by a process per
test file, and 65s by `workers: 8`.

## Why node:test, and the module mocks by in-thread hooks

Two problems of coverage, which expect-node solves apart:

- **The code a test runs out of its process.** A test that runs a cli in a subprocess, or code in a worker thread, gets
  no coverage of it with Vitest: its v8 provider measures the workers of Vitest only, and they run the code transformed
  by Vite. Merging the raw coverage of the subprocesses (`NODE_V8_COVERAGE`, with Monocart or c8) does not map either:
  the coverage of the code Vite transformed has offsets of its own, not the ones of the sources. node:test measures the
  test files, their subprocesses and their worker threads with `NODE_V8_COVERAGE` and merges them, and node runs
  TypeScript by stripping its types in place, the offsets of the sources kept. This is why expect-node runs on
  node:test. Its merge of the coverage of the processes drops a block run by none within a block another one reports
  (a branch never run counted as covered, by the order it reads them): the bin merges them itself, by the trees of
  their blocks (the merge of c8), into the one node:test reads.
- **The coverage of a module mocked.** The module mocks of node:test (`mock.module`), and quibble, run off-thread module
  hooks: the thread of the hooks compiles the module mocked and records a coverage of zero under its URL, which node
  merges over the one of the tests by URL alone (nodejs/node#65946). A module covered at 92% by its tests was reported at
  11% once another test file mocked it. expect-node mocks by in-thread hooks of its own (`module.registerHooks`), which
  compile nothing on another thread. This one is a problem of node:test only: `vi.mock` goes through the module runner of
  Vite, not through the loader hooks of node, so the hooks change nothing for Vitest.

## The API

The names Jest and Vitest share, so that a migration renames the imports and `vi` or `jest`:

- `describe`, `it` (and `test`), with `.each(table)` (its name with `%s`, `%d`, `%i`, `%j`, `%o`), `.skipIf(condition)`,
  `.runIf(condition)`, `.only`, `.skip` and `.todo(name)`; the options before the function, the timeout in the format
  of the compatibility (see Compatibility).
  The function of a test gets a context whose `skip()` ends it skipped; with the compatibility `jest` or `mocha`, a
  function of a parameter gets `done` instead, to call once it ends (an error failing it), its `skip()` too.
- `beforeAll`, `afterAll`, `beforeEach`, `afterEach`, the timeout after the function in the format of the compatibility,
  which may end by a callback it gets (`done`, an error failing the hook) like Jest and mocha; `before` and `after`,
  the names of mocha.
- `expect`: the one of Jest, with a message after the value like Vitest (`expect(value, 'the value').toBe(1)`). The
  matchers of a project (`expect.extend`) are typed in `Matchers` of expect-node, the one of Jest bundled in it:
  `declare module 'expect-node' { interface Matchers<R extends void | Promise<void>, T = unknown> { toBeOdd(): R } }`.
- `exnode`, the `vi` of Vitest, the `jest` of Jest, the `esmocha` of esmocha:
  - `fn`, `spyOn`, `isMockFunction`, `mocked`, `clearAllMocks`, `resetAllMocks`, `restoreAllMocks`: jest-mock; all but
    `mocked` exported by themselves too, like esmocha.
  - `await exnode.mock(specifier, exports | importOriginal => exports)`: mocks a module for the imports after it, its
    specifier resolved from the calling file (relative, a package, a subpath import), and gives its exports. The exports
    given are over the ones of the module, so the modules importing other names of it still link; without them, every
    export is mocked by jest-mock (its functions mock functions). `unmock(specifier)` and `resetModules()` (`reset()` of
    esmocha) give the module itself again to the imports after them, `importActual(specifier)` gives it mocked or not;
    `doMock` and `doUnmock` are `mock` and `unmock`. Unlike `vi.mock`, it is not hoisted: import the module under test
    after it, with `await import(...)`: a module imported before keeps the module itself. With `reimport: true` in the
    configuration, or in the options of a mock alone (`exnode.mock(specifier, exports, { reimport: true })`), a module
    of the project imported before is imported again while a module is mocked so, like quibble of esmocha does, so the
    module under test sees the mock even when the test file imported it first (the packages, `node_modules`, are not
    imported again); but a module imported again is a second instance of it, with a state and classes of its own
    (`instanceof` tells them apart). The bin merges the coverage of the instances as the module's, a block covered by
    any of them. The mocks are in-thread
    hooks (`module.registerHooks`): the module mocks of node run off-thread hooks, whose thread records a coverage of
    zero for the module mocked, which node merges over the one of the tests (nodejs/node#65946).
  - `stubEnv(name, value)` (undefined deletes it), `stubGlobal(name, value)`: given back after each test
    (`unstubAllEnvs`, `unstubAllGlobals`).

## Snapshots

`toMatchSnapshot`, `toMatchInlineSnapshot`, `toThrowErrorMatchingSnapshot`, `toThrowErrorMatchingInlineSnapshot` and
`expect.addSnapshotSerializer`, the snapshot files of Jest, esmocha and Vitest read: in `__snapshots__/<test
file>.snap`, in the format of Jest 29 and later and of Vitest. The test file is the one running, like Jest and mocha: a
test a shared module declares for the test files calling it has its snapshots in theirs. A snapshot that does not match
fails its test once it ran, with every snapshot of it that does not match, like Jest. The new snapshots are written, but
in CI (`CI` set); `--update-snapshot` of the bin writes every one again, and removes the ones of the tests no longer
there when no test of the file failed (`UPDATE_SNAPSHOT=all`, or `new`, or `none`).

The snapshots are expect-node's own, without `jest-snapshot` and its dependencies: the format of the files of Jest, the
same serializers (the mocks too), messages and diffs. The snapshots are named as by Vitest, the titles of the suites and
of the test and its hint joined by `>` between spaces, or as by Jest and esmocha with `snapshotNames: 'jest'` in the
configuration, the titles joined by spaces and the hint after `:`. The files of Jest and of Vitest, and the snapshots of
the other names, are read as they are; by `snapshotMigration` in the configuration, `changed` (the default) writes a
file in the format of expect-node, its header `// expect-node Snapshot v1` and the names of the configuration, once it
changes, keeping it as it is else; `all` writes every file so at once, by a run with `--update-snapshot`, the other runs
as `changed`; `keep` keeps the names of the snapshots and the header of their file, which Jest or Vitest still read, the
new ones by the names of the configuration. The inline snapshots are written in the test file where the stack of the
call tells, the argument of the matcher replaced by a template literal, or added: a template of several lines indented
as it is, or not; a new one formatted as Prettier does it in Jest, its lines a level below the start of its call.
Without a parser or Prettier: node strips the types of TypeScript keeping the positions of the source.

## The bin

`exnode [--coverage] [--watch] [--forbid-only] [--update-snapshot] [--reporter <name>[:<file>]]... [--config <file>] [the options of node --test] [files or directories...]` (`exnode --help` lists them) runs the test files of the configuration, or the ones given, in
parallel, each in a process of its own; a directory given is its test files, the ones of the patterns of the
configuration in it, else of the default patterns of node:test, like mocha. A failed test fails the run; with
`--coverage`, a coverage under its minimum too.
`--watch` runs a test file again when it or a module it imports changes, by node:test, until Ctrl+C: each test file in a
process of its own, not by the workers, a worker keeping the modules it imported.
`--forbid-only` (or `forbidOnly: true`) fails a test or a suite declared only (`.only`, `{ only: true }`), at its site,
like mocha: a `.only` left behind fails the run in CI.

### The options of `node --test`

The bin takes the options of the runner of `node --test` that apply to it, of the same names and meaning, over the
configuration, its own ones kept beside them:

| Option of `node --test`                                                                                                                                                | What it does in the bin                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--test-name-pattern=<regex>`, `--test-skip-pattern=<regex>` (each repeated)                                                                                           | runs the tests whose names match, or the others; the snapshots of the tests not run kept as they are, never removed, with and without workers                 |
| `--test-only`                                                                                                                                                          | runs the tests declared only, their snapshots updated alone like a filter; `--forbid-only` fails them instead                                                 |
| `--test-concurrency=<n>`                                                                                                                                               | the test files run at once without workers (`concurrency`); with workers, `--workers`                                                                         |
| `--test-timeout=<ms>`                                                                                                                                                  | the timeout of each test and hook but their own (`timeout`)                                                                                                   |
| `--test-reporter=<name>`, `--test-reporter-destination=<file>` (each repeated)                                                                                         | the reporters, each to the destination of the same order (a file, `stdout` or `stderr`; the terminal when none); `--reporter <name>[:<destination>]` the same |
| `--test-shard=<index>/<total>`                                                                                                                                         | a share of the test files, of the index of them sorted modulo the total, with and without workers                                                             |
| `--experimental-test-coverage`, `--test-coverage-include`, `--test-coverage-exclude`, `--test-coverage-lines`, `--test-coverage-branches`, `--test-coverage-functions` | the coverage, `--coverage` the same, and its files and minimums (`coverage`)                                                                                  |
| `--test-update-snapshots`                                                                                                                                              | `--update-snapshot`                                                                                                                                           |
| `--test-force-exit`                                                                                                                                                    | the process ended once the tests ran                                                                                                                          |
| `--watch`                                                                                                                                                              | the test files run again when they change                                                                                                                     |

The options of the newer versions of `node --test`, given to it when the node running the bin takes them. Else the run
fails, telling it, when ignoring the option would change what runs, is measured or written (`--test-global-setup`,
`--experimental-test-tag-filter`, `--test-coverage-include-all`); the others are ignored, the run telling it (an order,
the failed tests alone, all of them run instead). The options: `--test-global-setup=<file>` (its `globalSetup` and `globalTeardown`), `--test-randomize` and
`--test-random-seed=<n>` (the tests in a random order), `--test-rerun-failures=<file>` (the tests failed in the
previous run alone, their snapshots kept like a filter's), `--test-coverage-include-all` and
`--experimental-test-tag-filter=<expression>` (the tests of the `tags` of their options matching, like a filter).

Left out: `--test-isolation` (and `--experimental-test-isolation`), the workers instead, `none` importing every test
file before running any, which the mocks and the hooks of each test file need; `--experimental-test-module-mocks`,
`exnode.mock` instead, without the coverage of zero of the module mocked; `--watch-path`, `--watch-preserve-output`
and `--watch-kill-signal`, of the watch of the `node` command, not of the runner.

The configuration is an `expect-node.config.ts` (or `.mts`, `.js`, `.mjs`) of the cwd:

```ts
import { defineConfig } from 'expect-node/config';

export default defineConfig({
  // The test files, the default patterns of node:test when none.
  files: ['packages/*/test/**/*.test.ts'],
  // Imported first by each test file and the workers it starts, by their absolute path.
  import: ['test/hooks.ts'],
  // Imported by each test process only, before its test files: hooks of the tests, of each test file.
  setupFiles: ['test/setup.ts'],
  // The root hook plugins of mocha (modules exporting mochaHooks), by a package or a path: of each test file too.
  mochaHooks: ['yeoman-test/mocha-cleanup'],
  timeout: 600_000,
  // The test files by processes reused, as many as the cores.
  workers: true,
  // Run once in the runner: the test files inherit its environment.
  setup: () => {
    process.env.MY_CACHE = '/tmp/my-cache';
  },
  coverage: { include: ['packages/*/src/**/*.ts'], lines: 100, branches: 90, functions: 100 },
  // The reporters, spec to the terminal when none: the --reporter of the bin replaces them.
  reporters: ['spec', 'lcov:coverage/lcov.info'],
});
```

A failed test is located in its test file (`test at test/sum.test.ts:12:3`), the line of its `it`.

The modules of `import` are imported by the worker threads and the subprocesses a test starts too (`--import`), for
module hooks and aliases they need as well. The `setupFiles`, like the ones of Vitest, are imported by the test process
alone: the hooks of the tests (a cleanup after each test file), which the threads and the subprocesses would otherwise
run too, or whose dependencies would change them.

### Compatibility

`compatibility` in the configuration is the API the tests are written for, `node` (node:test) by default: the format of
their timeouts, and with `mocha` the `this` of mocha. A timeout in the format of another compatibility fails, telling
the one it is of, never ignored; so do options after the function of a test or a suite, which node:test ignores.

| `compatibility`  | A test                                    | A suite                                               | A hook                           |
| ---------------- | ----------------------------------------- | ----------------------------------------------------- | -------------------------------- |
| `node` (default) | `{ timeout }` before the function         | `{ timeout }` before the function: of the whole suite | `{ timeout }` after the function |
| `vitest`         | `{ timeout }` before or a number after it | `{ timeout }` before or a number after: of each test  | a number after the function      |
| `jest`           | a number after the function               | none                                                  | a number after the function      |
| `mocha`          | `this.timeout(ms)`                        | `this.timeout(ms)`: of each of its tests and hooks    | `this.timeout(ms)`               |

Without a timeout of their own nor of the configuration, the tests and the hooks have the one of the compatibility by
default. Without a `compatibility`, or with `node`, it is `Infinity`, as of node:test: a test that hangs is not ended,
set a `timeout` to end it.

| `compatibility`  | A test     | A hook     |
| ---------------- | ---------- | ---------- |
| `node` (default) | `Infinity` | `Infinity` |
| `vitest`         | 5000ms     | 10000ms    |
| `jest`           | 5000ms     | 5000ms     |
| `mocha`          | 2000ms     | 2000ms     |

The `timeout` of the configuration, or `--test-timeout`, is the one of each test and hook but their own, `0` or
`Infinity` for none, which expect-node gives them: node:test, on node 22, would time out a whole test file with it. A
test timed out fails, but what it left open (a timer, a server) keeps its process running: `--test-force-exit` ends it.
With `mocha`, `this.timeout(ms)` in a test or a hook running is its timeout from then, `0` for none, like mocha: the
timeouts are expect-node's, from the `timeout` of the configuration, node:test not taking one for a test running.

### From mocha or esmocha

From esmocha, a test file importing the module under test before mocking what it imports needs the `reimport` of its
mock (`exnode.mock(specifier, exports, { reimport: true })`), or to import the module under test after the mock.

`compatibility: 'mocha'` (formerly `mocha: true`) gives the tests, the suites and the hooks the `this` of mocha:
`this.skip()` skips the test, in a suite or a `before` the tests of its suite, in a `beforeEach` the test;
`this.timeout(ms)` is the timeout of the test or the hook, of a suite its tests and hooks (see Compatibility). It is
deprecated, for a migration: each warns once (`EXNODE_MOCHA_THIS`), and the types mark it. From esmocha, the imports of `esmocha` become the ones of `expect-node`, `esmocha` becoming `exnode`, and
`esmocha.mock(specifier, import(specifier))`, every export mocked, becomes `exnode.mock<typeof import(specifier)>(specifier)`.

The root hook plugins of mocha, given to it by `--require` (a module exporting `mochaHooks`: `beforeAll`, `beforeEach`,
`afterAll`, `afterEach`, each a hook or an array of them, or a function giving them), are given by `mochaHooks`, their
specifiers from the cwd: `mochaHooks: ['yeoman-test/mocha-cleanup']`. Imported by the test processes like the setup
files, their hooks are of each test file, as with mocha `--parallel`.

A reporter is one of node:test (`spec`, `tap`, `dot`, `junit`, `lcov`) or the path of a module of one (its default
export, like an async generator of the events), to the terminal or, after a `:`, to a file: `--reporter dot --reporter
lcov:coverage/lcov.info` prints dots and writes the coverage for a CI to publish.

A module of a source map (compiled, or given by a loader, like a template) is measured on its own lines by default, like
node:test without `--enable-source-maps`: told on the lines of another file, its coverage is wrong without an error. With
`sourceMaps: true` in the `coverage` of the configuration it is told on its sources. node takes that option only as it
starts, so the bin runs itself again with it (the configuration is imported twice, its `setup` run once), without the need
of `NODE_OPTIONS` in a script. The test processes do not get it: it would change the stacks of their errors.

What is not worth a test is ignored where it is, with node's comments: `/* node:coverage ignore next */`,
`/* node:coverage disable */` and `/* node:coverage enable */`. A comment line inside a block that never runs counts as
not covered: put the `disable` at the end of the last line that runs.

## Requirements

Node.js 22.15 or newer (`module.registerHooks`, `util.getCallSites`); a configuration and tests in TypeScript need the
type stripping of Node.js, on by default from 22.18.
