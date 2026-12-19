// Models use JSON records with fixed field order. Each queue entry owns a shortest witness.
/**
 * @template S
 * @param {S} start
 * @param {Record<string, (state: S) => S>} events
 * @param {(state: S) => void} check
 */
export function explore(start, events, check) {
  const queue = [{ state: start, path: /** @type {string[]} */ ([]) }];
  const seen = new Set([JSON.stringify(start)]);
  check(start);
  for (const { state, path } of queue) {
    for (const [name, step] of Object.entries(events)) {
      const trace = [...path, name];
      try {
        const before = JSON.stringify(state);
        const next = step(state);
        if (JSON.stringify(state) !== before) throw new Error("Input mutation");
        check(next);
        const key = JSON.stringify(next);
        if (!seen.has(key)) {
          seen.add(key);
          queue.push({ state: next, path: trace });
          if (queue.length > 10000) throw new Error("State limit exceeded");
        }
      } catch (cause) {
        throw new Error(trace.join(" > "), { cause });
      }
    }
  }
  return seen.size;
}

export function memoryStorage() {
  const values = new Map(/** @type {[string, string][]} */ ([]));
  return {
    /** @param {string} key */
    getItem(key) { return values.get(key) ?? null; },
    /** @param {string} key @param {string} value */
    setItem(key, value) { values.set(key, value); },
    /** @param {string} key */
    removeItem(key) { values.delete(key); }
  };
}

export function barrier() {
  let release = () => {};
  const pending = new Promise(resolve => { release = () => resolve(undefined); });
  return { pending, release };
}
