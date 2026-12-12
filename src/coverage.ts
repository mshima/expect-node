/**
 * The coverage of a run. node:test merges the coverage files of V8 of its test processes by the URL of each script, but
 * its merge of the blocks of a function drops a block uncovered by all of them, within a block the others report (a
 * branch never run counted as covered, by the order it reads the files). The bin merges them itself instead as each
 * test process ends, by the trees of their blocks (the merge of c8, @bcoe/v8-coverage), into one file node:test reads
 * alone: a block covered by any process, uncovered by all uncovered. A module imported again (by `reimport`, see
 * mocks.ts), a second instance of it of a URL of its own (`?exnode=<generation>`), is merged as the module itself.
 * node:test reports a file per URL still: the bin merges them by file before the reporters read the coverage, and
 * checks the minimums on it (node:test would check them on the files).
 */
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mergeProcessCovs } from '@bcoe/v8-coverage';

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
  // A line ignored by a comment of node is not among the lines: a branch or a function on it is covered, as node counts.
  const counted = new Set(file.lines.map(({ line }) => line));
  for (const [kind, entries] of KINDS) {
    const total = file[entries].length;
    const covered = file[entries].filter(({ line, count }) => count > 0 || !counted.has(line)).length;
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

/** The URL of a module imported again (`?exnode=<generation>`, see mocks.ts) as the one of the module itself. */
const itself = (url: string) => url.replace(/([?&])exnode=\d+(&|$)/, (_, before: string, after: string) => (after ? before : ''));

type Range = { startOffset: number; endOffset: number; count: number };
type ScriptCoverage = { url: string; functions: { ranges: Range[] }[] };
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

/**
 * A script of a module imported again as the module itself: its URL, and the end of its code, which node ends by its
 * URL when it strips the types of TypeScript (`//# sourceURL=<URL>`), past the end of the file.
 */
const asItself = (script: ScriptCoverage): ScriptCoverage => {
  const url = itself(script.url);
  const longer = script.url.length - url.length;
  if (longer === 0) return script;
  const end = Math.max(...script.functions.flatMap(({ ranges }) => ranges.map(({ endOffset }) => endOffset)));
  let length = Infinity;
  try {
    length = readFileSync(fileURLToPath(url), 'utf8').length;
  } catch {
    // A module of no file left: its end as it is.
  }
  if (end > length) {
    for (const { ranges } of script.functions) for (const range of ranges) if (range.endOffset === end) range.endOffset -= longer;
  }
  return { ...script, url };
};

/** The coverage files of V8 node:test reads (`coverage-<pid>-<time>-<sequence>.json`), and the one merged of them. */
const COVERAGE_FILE = /^coverage-\d+-\d{13}-\d+\.json$/;
const MERGED = 'coverage-0-0000000000000-0.json';

/**
 * The merge of the coverage files of V8 of the test processes in a folder: each time, the ones written whole since (a
 * file written partly read the next time, once its process ended) merged into one, their files removed.
 */
export const v8Merger = (folder: string) => {
  let merged: V8Coverage | undefined;
  const maps: SourceMaps = {};
  return (): void => {
    const files: string[] = [];
    const coverages: V8Coverage[] = [];
    for (const name of readdirSync(folder)) {
      if (!COVERAGE_FILE.test(name) || name === MERGED) continue;
      const file = join(folder, name);
      const coverage = parse(readFileSync(file, 'utf8'));
      if (!coverage) continue;
      files.push(file);
      coverages.push(coverage);
      for (const [url, map] of Object.entries(coverage['source-map-cache'] ?? {})) {
        if (map.data?.sources) map.data.sources = map.data.sources.map(itself);
        maps[itself(url)] = map;
      }
    }
    if (coverages.length === 0) return;
    merged = mergeProcessCovs([
      ...(merged ? [merged] : []),
      ...coverages.map(({ result }) => ({ result: result.map(asItself) })),
    ]) as V8Coverage;
    const sourceMaps = Object.keys(maps).length > 0 ? { 'source-map-cache': maps } : {};
    writeFileSync(join(folder, MERGED), JSON.stringify({ ...merged, ...sourceMaps }));
    for (const file of files) rmSync(file);
  };
};

/** The events of a run of node:test the bin reads: the coverage, and the diagnostic it tells an unmet minimum by. */
type Run = {
  on: ((event: 'test:coverage', listener: (data: { summary: Summary }) => void) => unknown) &
    ((event: 'test:complete', listener: (data: { nesting: number }) => void) => unknown);
  diagnostic: (nesting: number, loc: undefined, message: string, level: string) => void;
};

/**
 * The coverage of a run merged by file before its reporters read it (node:test gives them the very summary it emits),
 * and its minimums checked on it: an unmet one told as node:test does, and failing the run.
 */
export const mergeCoverageOf = (run: Run, minimums: Minimums, coverage = false): void => {
  // The coverage files of V8 of the test processes merged as each ends (a test file, or one of a worker or of a test
  // process telling it), in the folder of node:test (NODE_V8_COVERAGE of its run): the last one before node:test reads
  // them. A failure leaves them to node:test, never failing the run.
  let merge: (() => void) | undefined;
  run.on('test:complete', ({ nesting }) => {
    const folder = process.env.NODE_V8_COVERAGE;
    if (!coverage || nesting !== 0 || !folder) return;
    try {
      merge ??= v8Merger(folder);
      merge();
    } catch (error) {
      coverage = false;
      process.emitWarning(`The coverage of the test processes is merged by node:test: ${String(error)}`);
    }
  });
  run.on('test:coverage', ({ summary }) => {
    // A run of watch again, its coverage of its own.
    merge = undefined;
    mergeCoverage(summary);
    for (const message of unmetMinimums(summary, minimums)) {
      run.diagnostic(0, undefined, message, 'error');
      process.exitCode = 1;
    }
  });
};
