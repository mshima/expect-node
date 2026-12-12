import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { mergeCoverageOf, v8Merger } from '../src/coverage.ts';
import { describe, expect, it } from '../src/index.ts';

type Entry = { line: number; count: number };
const counts = (kind: string, entries: Entry[], ignored = 0) => {
  const total = entries.length + ignored;
  const covered = entries.filter(({ count }) => count > 0).length + ignored;
  return {
    [`total${kind}Count`]: total,
    [`covered${kind}Count`]: covered,
    [`covered${kind}Percent`]: total === 0 ? 100 : (covered / total) * 100,
  } as Record<string, number>;
};
/** The coverage of an instance of a file, as node:test reports it: a line ignored counted, covered. */
const instance = (path: string, functions: (Entry & { name: string })[], branches: Entry[], lines: Entry[], ignored = 0) => ({
  path,
  functions,
  branches,
  lines,
  ...counts('Line', lines, ignored),
  ...counts('Branch', branches),
  ...counts('Function', functions),
});

/** A run emitting the coverage of the files given, with the minimums given: the summary merged, the diagnostics told. */
const runOf = (files: ReturnType<typeof instance>[], minimums: Record<string, number>) => {
  const run = Object.assign(new EventEmitter(), { diagnostics: [] as string[] });
  const diagnostic = (_nesting: number, _loc: undefined, message: string) => run.diagnostics.push(message);
  mergeCoverageOf(Object.assign(run, { diagnostic }), minimums);
  const summary = { files, totals: {} as Record<string, number> };
  const exitCode = process.exitCode;
  try {
    run.emit('test:coverage', { summary });
    return { summary, diagnostics: run.diagnostics, failed: process.exitCode === 1 };
  } finally {
    process.exitCode = exitCode;
  }
};

describe('the coverage merged by file', () => {
  it('merges the instances of a file, a function covered by any of them', () => {
    const { summary, diagnostics, failed } = runOf(
      [
        instance(
          '/lib.ts',
          [
            { name: 'one', line: 3, count: 1 },
            { name: 'two', line: 4, count: 0 },
          ],
          [
            { line: 3, count: 1 },
            { line: 3, count: 0 },
          ],
          [
            { line: 3, count: 1 },
            { line: 4, count: 0 },
          ],
        ),
        instance(
          '/lib.ts',
          [
            { name: 'one', line: 3, count: 0 },
            { name: 'two', line: 4, count: 2 },
          ],
          [
            { line: 3, count: 0 },
            { line: 3, count: 1 },
          ],
          [
            { line: 3, count: 0 },
            { line: 4, count: 2 },
          ],
        ),
        instance('/empty.ts', [], [], []),
      ],
      { lines: 100, branches: 100, functions: 100 },
    );
    expect(summary.files).toHaveLength(2);
    expect(summary.files[0]).toMatchObject({
      functions: [
        { name: 'one', count: 1 },
        { name: 'two', count: 2 },
      ],
      branches: [
        { line: 3, count: 1 },
        { line: 3, count: 1 },
      ],
      totalFunctionCount: 2,
      coveredFunctionCount: 2,
      coveredFunctionPercent: 100,
      coveredBranchPercent: 100,
      coveredLinePercent: 100,
    });
    // A file of nothing to cover is covered.
    expect(summary.files[1]).toMatchObject({ coveredFunctionPercent: 100, totalFunctionCount: 0 });
    expect(summary.totals).toMatchObject({ totalFunctionCount: 2, coveredFunctionCount: 2, coveredFunctionPercent: 100 });
    expect({ diagnostics, failed }).toEqual({ diagnostics: [], failed: false });
  });

  it('keeps a file of one instance as node counts it', () => {
    const file = { ...instance('/one.ts', [], [{ line: 2, count: 0 }], [{ line: 1, count: 1 }], 1), coveredBranchCount: 1 };
    const { summary } = runOf([file], {});
    expect(summary.files[0]).toBe(file);
  });

  it('counts a line ignored, and a branch and a function on one, as covered, as node', () => {
    const { summary } = runOf(
      [1, 2].map(() =>
        instance(
          '/ignored.ts',
          [{ name: 'path', line: 2, count: 0 }],
          [{ line: 2, count: 0 }],
          [
            { line: 1, count: 1 },
            { line: 3, count: 0 },
          ],
          1,
        ),
      ),
      {},
    );
    expect(summary.files[0]).toMatchObject({
      totalLineCount: 3,
      coveredLineCount: 2,
      coveredBranchPercent: 100,
      coveredFunctionPercent: 100,
    });
  });

  it('tells the minimums the merged coverage does not meet, failing the run', () => {
    const { summary, diagnostics, failed } = runOf(
      [instance('/lib.ts', [{ name: 'one', line: 1, count: 0 }], [], [{ line: 1, count: 1 }])],
      { lines: 100, functions: 50 },
    );
    expect(summary.totals).toMatchObject({ coveredLinePercent: 100, coveredBranchPercent: 100, coveredFunctionPercent: 0 });
    expect(diagnostics).toEqual(['Error: 0.00% function coverage does not meet threshold of 50%.']);
    expect(failed).toBe(true);
  });
});

type Range = { startOffset: number; endOffset: number; count: number };
const range = (startOffset: number, endOffset: number, count: number): Range => ({ startOffset, endOffset, count });
const fn = (functionName: string, ...ranges: Range[]) => ({ functionName, isBlockCoverage: true, ranges });
type Merged = { result: { url: string; functions: unknown[] }[]; 'source-map-cache'?: unknown };

/** A folder of coverage files of V8, removed after. */
const inFolder = async (test: (folder: string) => Promise<void>) => {
  const folder = await mkdtemp(join(tmpdir(), 'expect-node-v8-'));
  try {
    await test(folder);
  } finally {
    await rm(folder, { recursive: true });
  }
};
const MERGED = /^coverage-\d+-\d{13}-4294967295\.json$/;
/** The coverage merged in a folder, its file the only one of coverage there. */
const mergedIn = async (folder: string) => {
  const files = (await readdir(folder)).filter(file => file.startsWith('coverage-'));
  expect(files).toEqual([expect.stringMatching(MERGED)]);
  return JSON.parse(await readFile(join(folder, files[0]), 'utf8')) as Merged;
};
const write = (folder: string, name: string, coverage: unknown) =>
  writeFile(join(folder, name), typeof coverage === 'string' ? coverage : JSON.stringify(coverage));

describe('the coverage of V8 of the test processes merged', () => {
  it('keeps a block uncovered by every process, within a block another one reports alone', () =>
    inFolder(async folder => {
      // A catch run twice by the first process, its branch never run; run by none of the second, within its function.
      const url = 'file:///lib.js';
      await write(folder, 'coverage-1-1797000000000-0.json', {
        result: [{ url, functions: [fn('load', range(0, 100, 3), range(40, 90, 2), range(60, 70, 0))] }],
      });
      await write(folder, 'coverage-2-1797000000001-0.json', {
        result: [
          { url, functions: [fn('load', range(0, 100, 42), range(40, 90, 0))] },
          // node:test leaves a script of no file out.
          { url: 'node:internal/main', functions: [fn('', range(0, 5, 1))] },
        ],
      });
      // Not a coverage file of V8, left as it is.
      await write(folder, 'other.json', '{}');
      const { read, write: writeMerged } = v8Merger(folder);
      read();
      writeMerged();
      expect(await readdir(folder)).toContain('other.json');
      const { result } = await mergedIn(folder);
      expect(result).toEqual([{ scriptId: '0', url, functions: [fn('load', range(0, 100, 45), range(40, 90, 2), range(60, 70, 0))] }]);
    }));

  it('keeps a function of blocks run by none a function of blocks, node:test counting its branch', () =>
    inFolder(async folder => {
      // A function compiled and never called (the fields of a class never made), by three processes.
      for (const pid of [1, 2, 3]) {
        await write(folder, `coverage-${pid}-1797000000000-0.json`, {
          result: [{ url: 'file:///lib.js', functions: [fn('', range(0, 100, 1)), fn('fields', range(10, 20, 0))] }],
        });
      }
      const { read, write: writeMerged } = v8Merger(folder);
      read();
      writeMerged();
      const { result } = await mergedIn(folder);
      expect(result[0].functions).toEqual([fn('', range(0, 100, 3)), fn('fields', range(10, 20, 0))]);
    }));

  it('merges a module of a query as the module itself, the end of its TypeScript and its source maps too', () =>
    inFolder(async folder => {
      const file = join(folder, 'lib.ts');
      await writeFile(file, 'export const one = 1;\n');
      const url = pathToFileURL(file).href;
      // node ends a module of TypeScript by its URL (`\n\n//# sourceURL=<URL>`), past the end of the file: of the
      // one imported again, by its query.
      const end = (query = '') => 22 + `\n\n//# sourceURL=${url}${query}`.length;
      const itself = { url, functions: [fn('', range(0, end(), 1))] };
      const again = { url: `${url}?exnode=2`, functions: [fn('', range(0, end('?exnode=2'), 1))] };
      const other = { url: `${url}?v=1#top`, functions: [fn('', range(0, end('?v=1#top'), 1))] };
      // A module of an end of its own (a loader adding to it): its end kept, a function apart.
      const added = { url: `${url}?exnode=3`, functions: [fn('', range(0, 40, 1))] };
      const gone = { url: `${pathToFileURL(join(folder, 'gone.ts')).href}?exnode=2`, functions: [fn('', range(0, 5, 1))] };
      const maps = {
        [`${url}?exnode=2`]: { data: { sources: ['lib.ts?exnode=2', `${url}?exnode=2`, 'webpack://lib?x'] } },
        'file:///other.js': {},
      };
      await write(folder, 'coverage-1-1797000000000-0.json', {
        result: [itself, again, other, added, gone],
        'source-map-cache': maps,
      });
      // A file of a process ending, written partly: read the next time, once written whole.
      await write(folder, 'coverage-2-1797000000001-0.json', '{"result":[');
      const { read, write: writeMerged } = v8Merger(folder);
      read();
      await write(folder, 'coverage-2-1797000000001-0.json', { result: [{ url, functions: [fn('', range(0, end(), 2))] }] });
      read();
      // Read once.
      read();
      writeMerged();
      expect(await readdir(folder)).toContain('lib.ts');
      const merged = await mergedIn(folder);
      expect(merged.result).toEqual([
        expect.objectContaining({ url, functions: [fn('', range(0, end(), 5)), fn('', range(0, 40, 1))] }),
        expect.objectContaining({ url: pathToFileURL(join(folder, 'gone.ts')).href, functions: [fn('', range(0, 5, 1))] }),
      ]);
      expect(merged).toMatchObject({
        'source-map-cache': { [url]: { data: { sources: ['lib.ts', url, 'webpack://lib?x'] } }, 'file:///other.js': {} },
      });
    }));

  it('writes nothing of no file read, and a name of its own by each merger', () =>
    inFolder(async folder => {
      const outer = v8Merger(folder);
      outer.write();
      expect(await readdir(folder)).toEqual([]);
      await write(folder, 'coverage-1-1797000000000-0.json', { result: [{ url: 'file:///a.js', functions: [] }] });
      outer.read();
      outer.write();
      // The merge of a run of coverage within a test, in the folder of the run around it: merged by it as a process.
      await new Promise(resolve => setTimeout(resolve, 2));
      await write(folder, 'coverage-2-1797000000001-0.json', { result: [{ url: 'file:///b.js', functions: [] }] });
      const inner = v8Merger(folder);
      inner.read();
      inner.write();
      outer.read();
      outer.write();
      const { result } = await mergedIn(folder);
      expect(result.map(({ url }) => url)).toEqual(['file:///a.js', 'file:///b.js']);
    }));
});

describe('the merge of V8 of a run', () => {
  /** A run of coverage in a folder: its events emitted, the warnings told. */
  const runIn = (folder: string | undefined, coverage: boolean, events: (run: EventEmitter) => void) => {
    const run = Object.assign(new EventEmitter(), { diagnostic: () => undefined });
    const before = process.env.NODE_V8_COVERAGE;
    const warnings: string[] = [];
    // The warnings taken, not printed.
    const { emitWarning } = process;
    process.emitWarning = (warning: string | Error) => warnings.push(String(warning));
    try {
      if (folder === undefined) delete process.env.NODE_V8_COVERAGE;
      else process.env.NODE_V8_COVERAGE = folder;
      mergeCoverageOf(run, {}, coverage);
    } finally {
      if (before === undefined) delete process.env.NODE_V8_COVERAGE;
      else process.env.NODE_V8_COVERAGE = before;
    }
    try {
      events(run);
    } finally {
      process.emitWarning = emitWarning;
    }
    return warnings;
  };
  const coverage = { result: [{ url: 'file:///a.js', functions: [fn('', range(0, 5, 1))] }] };

  it('reads as each test process ends, and merges at the plan of the run, of its folder as it starts', () =>
    inFolder(async folder => {
      await write(folder, 'coverage-1-1797000000000-0.json', coverage);
      const warnings = runIn(folder, true, run => {
        run.emit('test:complete', { nesting: 1 });
        run.emit('test:complete', { nesting: 0 });
        run.emit('test:plan', { nesting: 1 });
        run.emit('test:plan', { nesting: 0 });
        run.emit('test:coverage', { summary: { files: [], totals: {} } });
        // The next run of watch, its folder removed: not merged.
        run.emit('test:plan', { nesting: 0 });
      });
      expect(warnings).toEqual([]);
      expect((await mergedIn(folder)).result).toEqual([expect.objectContaining({ url: 'file:///a.js' })]);
    }));

  it('merges nothing without coverage, or without a folder', () =>
    inFolder(async folder => {
      await write(folder, 'coverage-1-1797000000000-0.json', coverage);
      for (const [where, on] of [
        [folder, false],
        [undefined, true],
      ] as const) {
        runIn(where, on, run => run.emit('test:plan', { nesting: 0 }));
      }
      expect(await readdir(folder)).toEqual(['coverage-1-1797000000000-0.json']);
    }));

  it('leaves the merge to node:test on a failure, never failing the run', () => {
    const warnings = runIn(join(tmpdir(), 'expect-node-none'), true, run => {
      run.emit('test:complete', { nesting: 0 });
      run.emit('test:plan', { nesting: 0 });
    });
    expect(warnings).toEqual([expect.stringContaining('The coverage of the test processes is merged by node:test: Error: ENOENT')]);
  });
});
