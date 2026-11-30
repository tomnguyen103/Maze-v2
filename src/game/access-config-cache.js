const STORAGE_KEY = "echo-maze:access-config:v1";

/** @type {unknown} The last `GET /api/access/config` answer. */
let lastAccessConfig = null;

/**
 * True for a config with the three fields that the Offer and Daily guards read.
 *
 * @param {unknown} c
 * @returns {c is { rulesetGeneration: 1 | 2, dailyVersion: 1 | 2, dailyDate: string }}
 */
export function isRunAccessConfig(c) {
  const o = /** @type {Record<string, unknown> | null} */ (c);
  return (
    o !== null &&
    typeof o === "object" &&
    (o.rulesetGeneration === 1 || o.rulesetGeneration === 2) &&
    (o.dailyVersion === 1 || o.dailyVersion === 2) &&
    typeof o.dailyDate === "string"
  );
}

/** @param {(storage: Storage) => unknown} use */
function withStorage(use) {
  try {
    const storage = globalThis.localStorage;
    return storage ? use(storage) : null;
  } catch {
    return null;
  }
}

/**
 * The last access config read. A failed read keeps the previous one. An empty
 * page memory falls back to the config that the device stored last.
 */
export function lastRunAccessConfig() {
  if (isRunAccessConfig(lastAccessConfig)) return lastAccessConfig;
  const stored = withStorage((s) => {
    const parsed = JSON.parse(s.getItem(STORAGE_KEY) ?? "null");
    return isRunAccessConfig(parsed) ? parsed : null;
  });
  return stored;
}

/**
 * Stores a valid config in page memory and on the device. An invalid answer
 * changes nothing, so the last valid Offer state stays. Returns the config.
 *
 * @template T
 * @param {T} config
 */
export function rememberRunAccessConfig(config) {
  if (!isRunAccessConfig(config)) return config;
  lastAccessConfig = config;
  withStorage((s) => s.setItem(STORAGE_KEY, JSON.stringify(config)));
  return config;
}

/** Clears page memory and the device copy. Tests use it to reset state. */
export function forgetRunAccessConfig() {
  lastAccessConfig = null;
  withStorage((s) => s.removeItem(STORAGE_KEY));
}
