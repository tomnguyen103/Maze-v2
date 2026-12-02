/**
 * Zero-dependency deterministic PRNG, shrinking helpers, and property runner
 * for bug-fix regression property suites.
 */

const DEFAULT_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/**
 * Hash any string or number into an unsigned 32-bit seed.
 * @param {number | string} seed
 * @returns {number}
 */
export function normalizePrngSeed(seed) {
  if (typeof seed === "number" && Number.isFinite(seed)) {
    return (seed >>> 0) || 1;
  }
  const text = String(seed);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) || 1;
}

/**
 * @typedef {{
 *   seed: number,
 *   next: () => number,
 *   int: (min: number, max: number) => number,
 *   bool: (probability?: number) => boolean,
 *   pick: <T>(items: readonly T[]) => T,
 *   shuffle: <T>(items: readonly T[]) => T[],
 *   subarray: <T>(items: readonly T[], minLen?: number, maxLen?: number) => T[],
 *   string: (minLen: number, maxLen: number, alphabet?: string) => string
 * }} Rng
 */

/**
 * Create a Mulberry32 deterministic PRNG from a number or string seed.
 * @param {number | string} seed
 * @returns {Rng}
 */
export function createRng(seed) {
  const normalized = normalizePrngSeed(seed);
  let state = normalized;

  function next() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * @param {number} min
   * @param {number} max
   * @returns {number}
   */
  function int(min, max) {
    if (max < min) {
      throw new RangeError(`int(${min}, ${max}): max < min`);
    }
    return min + Math.floor(next() * (max - min + 1));
  }

  /** @param {number} [probability] */
  function bool(probability = 0.5) {
    return next() < probability;
  }

  /**
   * @template T
   * @param {readonly T[]} items
   * @returns {T}
   */
  function pick(items) {
    if (items.length === 0) {
      throw new RangeError("pick(): empty array");
    }
    return items[int(0, items.length - 1)];
  }

  /**
   * @template T
   * @param {readonly T[]} items
   * @returns {T[]}
   */
  function shuffle(items) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /**
   * @template T
   * @param {readonly T[]} items
   * @param {number} [minLen]
   * @param {number} [maxLen]
   * @returns {T[]}
   */
  function subarray(items, minLen = 0, maxLen = items.length) {
    const hi = Math.min(items.length, maxLen);
    const lo = Math.max(0, Math.min(minLen, hi));
    const len = int(lo, hi);
    return shuffle(items).slice(0, len);
  }

  /**
   * @param {number} minLen
   * @param {number} maxLen
   * @param {string} [alphabet]
   * @returns {string}
   */
  function string(minLen, maxLen, alphabet = DEFAULT_ALPHABET) {
    const len = int(minLen, maxLen);
    let out = "";
    for (let i = 0; i < len; i += 1) {
      out += alphabet[int(0, alphabet.length - 1)];
    }
    return out;
  }

  return {
    seed: normalized,
    next,
    int,
    bool,
    pick,
    shuffle,
    subarray,
    string
  };
}

/**
 * Shrink an integer toward `target` (defaults to 0).
 * @param {number} value
 * @param {number} [target]
 * @returns {number[]}
 */
export function shrinkInt(value, target = 0) {
  if (value === target) return [];
  /** @type {number[]} */
  const candidates = [target];
  let diff = value - target;
  while (Math.abs(diff) > 1) {
    diff = diff > 0 ? Math.floor(diff / 2) : Math.ceil(diff / 2);
    const candidate = value - diff;
    if (candidate !== value && !candidates.includes(candidate)) {
      candidates.push(candidate);
    }
  }
  const step = value > target ? value - 1 : value + 1;
  if (!candidates.includes(step)) {
    candidates.push(step);
  }
  return candidates;
}

/**
 * Shrink a string by removing halves and single characters down to `minLen`.
 * @param {string} value
 * @param {number} [minLen]
 * @returns {string[]}
 */
export function shrinkString(value, minLen = 0) {
  if (value.length <= minLen) return [];
  /** @type {string[]} */
  const out = [];
  if (minLen === 0) out.push("");
  const half = Math.max(minLen, Math.floor(value.length / 2));
  if (half < value.length) {
    out.push(value.slice(0, half));
    out.push(value.slice(value.length - half));
  }
  if (value.length - 1 >= minLen) {
    out.push(value.slice(0, -1));
    out.push(value.slice(1));
  }
  return [...new Set(out)].filter((s) => s.length >= minLen && s.length < value.length);
}

/**
 * Shrink an array by dropping chunks/elements and optionally shrinking items.
 * @template T
 * @param {readonly T[]} items
 * @param {(item: T) => T[]} [shrinkItem]
 * @param {number} [minLen]
 * @returns {T[][]}
 */
export function shrinkArray(items, shrinkItem, minLen = 0) {
  if (items.length < minLen) return [];
  /** @type {T[][]} */
  const candidates = [];
  if (items.length > minLen) {
    if (minLen === 0) candidates.push([]);
    const half = Math.max(minLen, Math.floor(items.length / 2));
    if (half < items.length) {
      candidates.push(items.slice(0, half));
      candidates.push(items.slice(items.length - half));
    }
    for (let i = 0; i < items.length; i += 1) {
      if (items.length - 1 >= minLen) {
        candidates.push([...items.slice(0, i), ...items.slice(i + 1)]);
      }
    }
  }
  if (shrinkItem) {
    for (let i = 0; i < items.length; i += 1) {
      for (const shrunk of shrinkItem(items[i])) {
        const next = [...items];
        next[i] = shrunk;
        candidates.push(next);
      }
    }
  }
  return candidates;
}

/**
 * Shrink a plain record object field-by-field using per-field shrinkers.
 * @template {Record<string, any>} T
 * @param {T} obj
 * @param {Partial<{ [K in keyof T]: (value: T[K]) => T[K][] }>} fieldShrinkers
 * @returns {T[]}
 */
export function shrinkRecord(obj, fieldShrinkers) {
  /** @type {T[]} */
  const candidates = [];
  for (const key of /** @type {(keyof T)[]} */ (Object.keys(fieldShrinkers))) {
    const shrinkFn = fieldShrinkers[key];
    if (!shrinkFn) continue;
    for (const shrunkVal of shrinkFn(obj[key])) {
      candidates.push({ ...obj, [key]: shrunkVal });
    }
  }
  return candidates;
}

/**
 * @template T
 * @typedef {{
 *   generate: (rng: Rng) => T,
 *   shrink?: (value: T) => T[]
 * }} Arbitrary
 */

/**
 * @template T
 * @param {((rng: Rng) => T) | Arbitrary<T>} spec
 * @returns {Arbitrary<T>}
 */
function toArbitrary(spec) {
  return typeof spec === "function" ? { generate: spec } : spec;
}

/** @param {unknown} value */
function formatValue(value) {
  try {
    return JSON.stringify(value, (_key, v) =>
      typeof v === "bigint" ? `${v}n` : v
    );
  } catch {
    return String(value);
  }
}

/**
 * Derive a deterministic per-iteration seed so run `index` is isolated.
 * @param {number} baseSeed
 * @param {number} index
 * @returns {number}
 */
function deriveRunSeed(baseSeed, index) {
  const mixed = (baseSeed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  return mixed === 0 ? 1 : mixed;
}

/**
 * Run a synchronous deterministic property check with greedy shrinking.
 *
 * @template T
 * @param {((rng: Rng) => T) | Arbitrary<T>} spec
 * @param {(value: T, meta: { runIndex: number, seed: number }) => unknown} predicate
 * @param {{ seed?: number | string, runs?: number, maxShrinks?: number, label?: string }} [options]
 */
export function forall(spec, predicate, options = {}) {
  const arb = toArbitrary(spec);
  const baseSeed = normalizePrngSeed(options.seed ?? 0x5eed1234);
  const runs = options.runs ?? 40;
  const maxShrinks = options.maxShrinks ?? 60;
  const label = options.label ?? "property";

  for (let i = 0; i < runs; i += 1) {
    const runSeed = deriveRunSeed(baseSeed, i);
    const rng = createRng(runSeed);
    const value = arb.generate(rng);
    let failure = checkSync(() => predicate(value, { runIndex: i, seed: runSeed }));
    if (!failure) continue;

    let minimal = value;
    let shrinkCount = 0;
    if (arb.shrink) {
      let improved = true;
      while (improved && shrinkCount < maxShrinks) {
        improved = false;
        for (const candidate of arb.shrink(minimal)) {
          if (shrinkCount >= maxShrinks) break;
          shrinkCount += 1;
          const nextFailure = checkSync(() =>
            predicate(candidate, { runIndex: i, seed: runSeed })
          );
          if (nextFailure) {
            minimal = candidate;
            failure = nextFailure;
            improved = true;
            break;
          }
        }
      }
    }

    throw new Error(
      `[${label}] Failed on run ${i} (baseSeed=${baseSeed}, runSeed=${runSeed}, shrinks=${shrinkCount}): ${failure.message}\nCounterexample: ${formatValue(minimal)}`,
      { cause: failure }
    );
  }
}

/**
 * Run an asynchronous deterministic property check with greedy shrinking.
 *
 * @template T
 * @param {((rng: Rng) => T) | Arbitrary<T>} spec
 * @param {(value: T, meta: { runIndex: number, seed: number }) => Promise<unknown> | unknown} predicate
 * @param {{ seed?: number | string, runs?: number, maxShrinks?: number, label?: string }} [options]
 */
export async function forallAsync(spec, predicate, options = {}) {
  const arb = toArbitrary(spec);
  const baseSeed = normalizePrngSeed(options.seed ?? 0x5eed1234);
  const runs = options.runs ?? 30;
  const maxShrinks = options.maxShrinks ?? 40;
  const label = options.label ?? "async-property";

  for (let i = 0; i < runs; i += 1) {
    const runSeed = deriveRunSeed(baseSeed, i);
    const rng = createRng(runSeed);
    const value = arb.generate(rng);
    let failure = await checkAsync(() =>
      predicate(value, { runIndex: i, seed: runSeed })
    );
    if (!failure) continue;

    let minimal = value;
    let shrinkCount = 0;
    if (arb.shrink) {
      let improved = true;
      while (improved && shrinkCount < maxShrinks) {
        improved = false;
        for (const candidate of arb.shrink(minimal)) {
          if (shrinkCount >= maxShrinks) break;
          shrinkCount += 1;
          const nextFailure = await checkAsync(() =>
            predicate(candidate, { runIndex: i, seed: runSeed })
          );
          if (nextFailure) {
            minimal = candidate;
            failure = nextFailure;
            improved = true;
            break;
          }
        }
      }
    }

    throw new Error(
      `[${label}] Failed on run ${i} (baseSeed=${baseSeed}, runSeed=${runSeed}, shrinks=${shrinkCount}): ${failure.message}\nCounterexample: ${formatValue(minimal)}`,
      { cause: failure }
    );
  }
}

/** @param {() => unknown} fn @returns {Error | null} */
function checkSync(fn) {
  try {
    const result = fn();
    if (
      result &&
      (typeof result === "object" || typeof result === "function") &&
      typeof /** @type {{ then?: unknown }} */ (result).then === "function"
    ) {
      return new Error(
        "forall received a Promise-like result; use forallAsync instead"
      );
    }
    return result === false ? new Error("Predicate returned false") : null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/** @param {() => Promise<unknown> | unknown} fn @returns {Promise<Error | null>} */
async function checkAsync(fn) {
  try {
    const result = await fn();
    return result === false ? new Error("Predicate returned false") : null;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}
