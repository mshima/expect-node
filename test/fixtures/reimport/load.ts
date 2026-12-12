import { dep } from './dep.ts';

/** A module whose blocks of V8 differ by instance: the catch run by the one imported again alone. */
export const load = (): number => {
  let value: number;
  try {
    value = dep();
  } catch (error) {
    throw new Error('no dep', { cause: error });
  }
  return value;
};
