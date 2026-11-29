// One value for each process. Next.js can load a module more than one time
// (one copy for each route bundle, and again after a dev reload).
// globalThis keeps one value for the process.
import "server-only";

const store = globalThis as Record<symbol, unknown>;

function keyOf(name: string): symbol {
  return Symbol.for(`shopping-lists.${name}`);
}

/** The value of `name` in this process. `make` runs only the first time. */
export function processSingleton<T>(name: string, make: () => T): T {
  return (store[keyOf(name)] ??= make()) as T;
}

/** True if this process has a value for `name`. */
export function hasProcessSingleton(name: string): boolean {
  return store[keyOf(name)] != null;
}
