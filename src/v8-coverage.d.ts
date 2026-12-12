/** The merge of the coverage of V8 of c8 (MIT, Charles Samborski and Benjamin Coe), which has no types of its own. */
declare module '@bcoe/v8-coverage' {
  export function mergeProcessCovs(processCovs: { result: unknown[] }[]): { result: unknown[] };
}
