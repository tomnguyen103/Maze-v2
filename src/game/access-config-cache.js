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
  if (lastAccessConfig !== null) return lastAccessConfig;
  const stored = withStorage((s) => {
    const parsed = JSON.parse(s.getItem(STORAGE_KEY) ?? "null");
    return isRunAccessConfig(parsed) ? parsed : null;
  });
  return stored;
}

/**
 * Stores the config in page memory and, when valid, on the device. A null
 * config clears both. Returns the config unchanged.
 *
 * @template T
 * @param {T} config
 */
export function rememberRunAccessConfig(config) {
  lastAccessConfig = config;
  withStorage((s) => {
    if (config === null) s.removeItem(STORAGE_KEY);
    else if (isRunAccessConfig(config)) s.setItem(STORAGE_KEY, JSON.stringify(config));
  });
  return config;
}
