/**
 * The coverage of a run. node:test merges the coverage files of V8 of its test processes by the URL of each script, but
 * its merge of the blocks of a function drops a block uncovered by all of them, within a block the others report (a
 * branch never run counted as covered, by the order it reads the files). The bin merges them itself instead, by the
 * trees of their blocks (the merge of c8, @bcoe/v8-coverage), into one file node:test reads alone: a block covered by
 * any process, uncovered by all uncovered. A module of a query (imported again by `reimport`, see mocks.ts, of
 * `?exnode=<generation>`) is merged as the module itself. node:test reports a file per URL still: the bin merges them
 * by file before the reporters read the coverage, and checks the minimums on it (node:test would check them on the
 * files).
 */
import { readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeCoverage } from 'node:v8';

import { mergeScriptCovs } from '@bcoe/v8-coverage';

type Count = { line: number; count: number };
type FileCoverage = {
  path: string;
  functions: (Count & { name: string })[];
  branches: Count[];
  lines: Count[];
} & Record<`${'total' | 'covered'}${Kind}Count`, number> &
  Record<`covered${Kind}Percent`, number>;
type Kind = 'Line' | 'Branch' | 'Function';
type Summary = { files: FileCoverage[]; totals: Record<string, number> };

const KINDS = [
  ['Line', 'lines'],
  ['Branch', 'branches'],
  ['Function', 'functions'],
] as const;

type Minimums = Partial<Record<'lines' | 'branches' | 'functions', number>>;

const percent = (covered: number, total: number) => (total === 0 ? 100 : (covered / total) * 100);

/**
 * The entries of the instances of a file, the counts of the alike summed: alike by their key (a function by its line
 * and its name, a branch or a line by its line) and their order among the ones of the same key of their instance.
 */
const sum = <T extends Count>(instances: T[][], key: (entry: T) => string): T[] => {
  const merged = new Map<string, T>();
  for (const entries of instances) {
    const seen = new Map<string, number>();
    for (const entry of entries) {
      const id = key(entry);
      const order = seen.get(id) ?? 0;
      seen.set(id, order + 1);
      const at = `${id}#${order}`;
      const before = merged.get(at);
      merged.set(at, before ? { ...before, count: before.count + entry.count } : entry);
    }
  }
  return [...merged.values()];
};

/** The coverage of a file of its instances, its counts and percents of them. */
const mergeFile = (instances: FileCoverage[]): FileCoverage => {
  // A file of one instance (the merge of V8 above made the instances of a module one) as node:test counts it.
  if (instances.length === 1) return instances[0];
  // The lines ignored by a comment of node are not among the lines: covered, as node counts them.
  const ignored = instances[0].totalLineCount - instances[0].lines.length;
  const file = {
    ...instances[0],
    functions: sum(
      instances.map(({ functions }) => functions),
      ({ line, name }) => `${line}:${name}`,
    ),
    branches: sum(
      instances.map(({ branches }) => branches),
      ({ line }) => String(line),
    ),
    lines: sum(
      instances.map(({ lines }) => lines),
      ({ line }) => String(line),
    ),
  };
  // A branch or a function on a line ignored is covered, as node counts it.
  const counted = new Set(file.lines.map(({ line }) => line));
  for (const [kind, entries] of KINDS) {
    const extra = kind === 'Line' ? ignored : 0;
    const total = file[entries].length + extra;
    const covered = file[entries].filter(({ line, count }) => count > 0 || !counted.has(line)).length + extra;
    Object.assign(file, {
      [`total${kind}Count`]: total,
      [`covered${kind}Count`]: covered,
      [`covered${kind}Percent`]: percent(covered, total),
    });
  }
  return file;
};

/** Merges the files of a summary of node:test in place, a file by its path, and its totals. */
export const mergeCoverage = (summary: Summary): void => {
  const byPath = new Map<string, FileCoverage[]>();
  for (const file of summary.files) byPath.set(file.path, [...(byPath.get(file.path) ?? []), file]);
  summary.files = [...byPath.values()].map(mergeFile);
  for (const [kind] of KINDS) {
    const total = summary.files.reduce((all, file) => all + file[`total${kind}Count`], 0);
    const covered = summary.files.reduce((all, file) => all + file[`covered${kind}Count`], 0);
    Object.assign(summary.totals, {
      [`total${kind}Count`]: total,
      [`covered${kind}Count`]: covered,
      [`covered${kind}Percent`]: percent(covered, total),
    });
  }
};

/** The minimums of the coverage a summary does not meet, as node:test tells them. */
export const unmetMinimums = (summary: Summary, minimums: Minimums) =>
  KINDS.flatMap(([kind, name]) => {
    const minimum = minimums[name];
    const actual = summary.totals[`covered${kind}Percent`];
    return minimum === undefined || actual >= minimum
      ? []
      : [`Error: ${actual.toFixed(2)}% ${kind.toLowerCase()} coverage does not meet threshold of ${minimum}%.`];
  });

/** The URL of a module of a query or a fragment (`?exnode=<generation>` of reimport, see mocks.ts) as the module's. */
const itself = (url: string) => (url.startsWith('file:') ? url.replace(/[?#].*$/, '') : url);

/** A source of a source map (a file, by a path or a URL of it) as the module's. */
const sourceItself = (source: string) => (/^[a-z][\w+.-]*:/i.test(source) ? itself(source) : source.replace(/[?#].*$/, ''));

type Range = { startOffset: number; endOffset: number; count: number };
type FunctionCoverage = { functionName: string; ranges: Range[]; isBlockCoverage: boolean };
type ScriptCoverage = { scriptId?: string; url: string; functions: FunctionCoverage[] };
type SourceMaps = Record<string, { data?: { sources?: string[] } }>;
type V8Coverage = { result: ScriptCoverage[]; 'source-map-cache'?: SourceMaps };

/** A coverage file of V8 written whole, or none: a process ending (another worker) may be writing it still. */
const parse = (text: string) => {
  try {
    return JSON.parse(text) as V8Coverage;
  } catch {
    return undefined;
  }
};

/** The end node gives a module of TypeScript of its URL when it strips its types: `\n\n//# sourceURL=<URL>`. */
const SOURCE_URL = '\n\n//# sourceURL='.length;

/**
 * A script of a module of a query as the module itself: its URL, and the end of its code when node ended it by its URL
 * (a module of TypeScript), longer than the module's by the query.
 */
const asItself = (script: ScriptCoverage): ScriptCoverage => {
  const url = itself(script.url);
  const longer = script.url.length - url.length;
  if (longer === 0) return script;
  const end = Math.max(...script.functions.flatMap(({ ranges }) => ranges.map(({ endOffset }) => endOffset)));
  let length: number | undefined;
  try {
    length = readFileSync(fileURLToPath(url), 'utf8').length;
  } catch {
    // A module of no file left: its end as it is.
  }
  // The end of a file of a byte order mark is one before, node reading it without.
  if (length !== undefined && [length, length - 1].some(code => end === code + SOURCE_URL + script.url.length)) {
    for (const { ranges } of script.functions) for (const range of ranges) if (range.endOffset === end) range.endOffset -= longer;
  }
  return { ...script, url };
};

/** The coverage files of V8 node:test reads (`coverage-<pid>-<time>-<sequence>.json`). */
const COVERAGE_FILE = /^coverage-\d+-\d{13}-\d+\.json$/;

/** The key of a function of a script, by its range, as @bcoe/v8-coverage matches them. */
const keyOf = (url: string, { ranges: [root] }: FunctionCoverage) => `${url} ${root.startOffset};${root.endOffset}`;

/**
 * The merge of the coverage files of V8 of the test processes in the folder of node:test: `read` merges the ones written
 * whole since (a file written partly read the next time, once its process ended), the scripts of a file of node:test
 * alone (the others node:test leaves out); `write` writes the merge into one file of a name of its own (a run of
 * coverage in a test leaves its files in the folder of the run around it), and removes the ones merged.
 */
export const v8Merger = (folder: string) => {
  const name = `coverage-${process.pid}-${String(Date.now()).padStart(13, '0')}-4294967295.json`;
  const scripts = new Map<string, ScriptCoverage>();
  const maps: SourceMaps = {};
  const merged = new Set<string>();
  // The functions of blocks: @bcoe/v8-coverage tells a function of no block run of none, which node:test counts no
  // branch of, by the processes that ran it of none.
  const blocks = new Set<string>();
  const read = (): void => {
    for (const file of readdirSync(folder)) {
      if (!COVERAGE_FILE.test(file) || file === name || merged.has(file)) continue;
      const coverage = parse(readFileSync(join(folder, file), 'utf8'));
      if (!coverage) continue;
      merged.add(file);
      for (const [url, map] of Object.entries(coverage['source-map-cache'] ?? {})) {
        if (map.data?.sources) map.data.sources = map.data.sources.map(sourceItself);
        maps[itself(url)] = map;
      }
      for (const script of coverage.result) {
        if (!script.url.startsWith('file:')) continue;
        const own = asItself(script);
        for (const fn of own.functions) if (fn.isBlockCoverage) blocks.add(keyOf(own.url, fn));
        const before = scripts.get(own.url);
        scripts.set(own.url, before ? (mergeScriptCovs([before, own]) as ScriptCoverage) : own);
      }
    }
  };
  const write = (): void => {
    if (merged.size === 0) return;
    const result = [...scripts.values()].map((script, index) => {
      for (const fn of script.functions) if (blocks.has(keyOf(script.url, fn))) fn.isBlockCoverage = true;
      return { ...script, scriptId: String(index) };
    });
    const sourceMaps = Object.keys(maps).length > 0 ? { 'source-map-cache': maps } : {};
    // Whole or none: written apart, then named as node:test reads it, before the files merged are removed.
    const partly = join(folder, `${name}.partly`);
    writeFileSync(partly, JSON.stringify({ result, ...sourceMaps }));
    renameSync(partly, join(folder, name));
    for (const file of merged) rmSync(join(folder, file));
    merged.clear();
  };
  return { read, write };
};

/** The events of a run of node:test the bin reads: the coverage, and the diagnostic it tells an unmet minimum by. */
type Run = {
  on: ((event: 'test:coverage', listener: (data: { summary: Summary }) => void) => unknown) &
    ((event: 'test:complete' | 'test:plan', listener: (data: { nesting: number }) => void) => unknown);
  diagnostic: (nesting: number, loc: undefined, message: string, level: string) => void;
};

/**
 * The coverage of a run merged by file before its reporters read it (node:test gives them the very summary it emits),
 * and its minimums checked on it: an unmet one told as node:test does, and failing the run.
 */
export const mergeCoverageOf = (run: Run, minimums: Minimums, coverage = false): void => {
  // The coverage files of V8 of the test processes read as each ends (a test file, or one of a worker or of a test
  // process telling it), in the folder of node:test (NODE_V8_COVERAGE, its own as it starts the run). Merged once they
  // all ended (the plan of the run, just before node:test reads them), with the coverage of the bin's process. A
  // failure leaves them to node:test, never failing the run.
  const folder = process.env.NODE_V8_COVERAGE;
  let merger = coverage && folder ? v8Merger(folder) : undefined;
  const merging = (step: (merger: ReturnType<typeof v8Merger>) => void) => {
    if (!merger) return;
    try {
      step(merger);
    } catch (error) {
      merger = undefined;
      process.emitWarning(`The coverage of the test processes is merged by node:test: ${String(error)}`);
    }
  };
  run.on('test:complete', ({ nesting }) => {
    if (nesting === 0) merging(({ read }) => read());
  });
  run.on('test:plan', ({ nesting }) => {
    if (nesting !== 0) return;
    merging(({ read, write }) => {
      takeCoverage();
      read();
      write();
    });
  });
  run.on('test:coverage', ({ summary }) => {
    // node:test takes the coverage of the first run of watch alone, its folder removed.
    merger = undefined;
    mergeCoverage(summary);
    for (const message of unmetMinimums(summary, minimums)) {
      run.diagnostic(0, undefined, message, 'error');
      process.exitCode = 1;
    }
  });
};
