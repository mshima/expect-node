import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { mergeCoverageOf, v8Merger } from '../src/coverage.ts';
import { describe, expect, it } from '../src/index.ts';

type Entry = { line: number; count: number };
/** The coverage of an instance of a file, as node:test reports it, its counts not mattering to the merge. */
const instance = (path: string, functions: (Entry & { name: string })[], branches: Entry[], lines: Entry[]) => ({
  path,
  functions,
  branches,
  lines,
  totalLineCount: 0,
  totalBranchCount: 0,
  totalFunctionCount: 0,
  coveredLineCount: 0,
  coveredBranchCount: 0,
  coveredFunctionCount: 0,
  coveredLinePercent: 0,
  coveredBranchPercent: 0,
  coveredFunctionPercent: 0,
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

  it('counts a branch and a function on a line ignored as covered, as node', () => {
    const { summary } = runOf(
      [instance('/ignored.ts', [{ name: 'path', line: 2, count: 0 }], [{ line: 2, count: 0 }], [{ line: 1, count: 1 }])],
      {},
    );
    expect(summary.files[0]).toMatchObject({ coveredBranchPercent: 100, coveredFunctionPercent: 100 });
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
const MERGED = 'coverage-0-0000000000000-0.json';

describe('the coverage of V8 of the test processes merged', () => {
  it('keeps a block uncovered by every process, within a block another one reports alone', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'expect-node-v8-'));
    try {
      // A catch run twice by the first process, its branch never run; run by none of the second, within its function.
      const first = {
        result: [{ scriptId: '1', url: 'file:///lib.js', functions: [fn('load', range(0, 100, 3), range(40, 90, 2), range(60, 70, 0))] }],
      };
      const second = { result: [{ scriptId: '2', url: 'file:///lib.js', functions: [fn('load', range(0, 100, 42), range(40, 90, 0))] }] };
      await writeFile(join(folder, 'coverage-1-1797000000000-0.json'), JSON.stringify(first));
      await writeFile(join(folder, 'coverage-2-1797000000001-0.json'), JSON.stringify(second));
      // Not a coverage file of V8, left as it is.
      await writeFile(join(folder, 'other.json'), '{}');
      v8Merger(folder)();
      expect((await readdir(folder)).sort()).toEqual([MERGED, 'other.json']);
      const { result } = JSON.parse(await readFile(join(folder, MERGED), 'utf8')) as { result: { functions: unknown[] }[] };
      expect(result[0].functions).toEqual([fn('load', range(0, 100, 45), range(40, 90, 2), range(60, 70, 0))]);
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it('merges a module imported again as the module itself, its end of TypeScript and its source maps too', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'expect-node-v8-'));
    try {
      const file = join(folder, 'lib.ts');
      await writeFile(file, 'export const one = 1;\n');
      const url = pathToFileURL(file).href;
      // node ends a module of TypeScript by its URL (`//# sourceURL=`), past the end of the file: of the one imported
      // again, by `?exnode=2`.
      const end = 22 + `\n\n//# sourceURL=${url}`.length;
      const itself = { url, functions: [fn('', range(0, end, 1))] };
      const again = { url: `${url}?exnode=2`, functions: [fn('', range(0, end + 9, 1))] };
      const gone = { url: `${pathToFileURL(join(folder, 'gone.ts')).href}?exnode=2&v=1`, functions: [fn('', range(0, 5, 1))] };
      const maps = { [`${url}?exnode=2`]: { data: { sources: ['lib.ts?exnode=2'] } }, 'file:///other.js': {} };
      await writeFile(
        join(folder, 'coverage-1-1797000000000-0.json'),
        JSON.stringify({ result: [itself, again, gone], 'source-map-cache': maps }),
      );
      // A file of a process ending, written partly: read the next time, once written whole.
      const partly = join(folder, 'coverage-2-1797000000001-0.json');
      await writeFile(partly, '{"result":[');
      const merge = v8Merger(folder);
      merge();
      expect(await readdir(folder)).toContain('coverage-2-1797000000001-0.json');
      await writeFile(partly, JSON.stringify({ result: [{ url, functions: [fn('', range(0, end, 2))] }] }));
      merge();
      // Nothing new: the file merged as it is.
      merge();
      expect((await readdir(folder)).sort()).toEqual([MERGED, 'lib.ts']);
      const merged = JSON.parse(await readFile(join(folder, MERGED), 'utf8')) as { result: { url: string; functions: unknown[] }[] };
      // Sorted by URL, as merged.
      expect(merged.result).toEqual([
        expect.objectContaining({ url: `${pathToFileURL(join(folder, 'gone.ts')).href}?v=1`, functions: [fn('', range(0, 5, 1))] }),
        expect.objectContaining({ url, functions: [fn('', range(0, end, 4))] }),
      ]);
      expect(merged).toMatchObject({ 'source-map-cache': { [url]: { data: { sources: ['lib.ts'] } }, 'file:///other.js': {} } });
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it('merges as each test process ends with the coverage of the run only, a failure left to node:test', () => {
    const run = Object.assign(new EventEmitter(), { diagnostic: () => undefined });
    const folder = process.env.NODE_V8_COVERAGE;
    const warnings: string[] = [];
    const warn = (warning: Error) => warnings.push(warning.message);
    process.on('warning', warn);
    try {
      process.env.NODE_V8_COVERAGE = join(tmpdir(), 'expect-node-none');
      mergeCoverageOf(run, {}, false);
      run.emit('test:complete', { nesting: 0 });
      const covered = Object.assign(new EventEmitter(), { diagnostic: () => undefined });
      mergeCoverageOf(covered, {}, true);
      covered.emit('test:complete', { nesting: 1 });
      // A folder of none: the merge stops, the run goes on.
      covered.emit('test:complete', { nesting: 0 });
      covered.emit('test:complete', { nesting: 0 });
      covered.emit('test:coverage', { summary: { files: [], totals: {} } });
      delete process.env.NODE_V8_COVERAGE;
      covered.emit('test:complete', { nesting: 0 });
    } finally {
      process.env.NODE_V8_COVERAGE = folder;
      if (folder === undefined) delete process.env.NODE_V8_COVERAGE;
    }
    // A warning is emitted on the next tick.
    return new Promise<void>(resolve => {
      setImmediate(() => {
        process.off('warning', warn);
        expect(warnings).toEqual([expect.stringContaining('The coverage of the test processes is merged by node:test: Error: ENOENT')]);
        resolve();
      });
    });
  });
});
