import { dep } from './dep.ts';

/**
 * A module whose blocks of V8 differ by instance and by process: the catch run by the one imported again alone, the
 * branch of a value thrown not an error by none.
 */
export const load = (): number => {
  let value: number;
  try {
    value = dep();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`no dep: ${detail}`, { cause: error });
  }
  return value;
};
