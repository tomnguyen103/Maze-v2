/** @type {unknown} The last `GET /api/access/config` answer. */
let lastAccessConfig = null;

/** The last access config read. A failed read keeps the previous one. */
export const lastRunAccessConfig = () => lastAccessConfig;

/**
 * Stores the config and returns it unchanged.
 *
 * @template T
 * @param {T} config
 */
export function rememberRunAccessConfig(config) {
  lastAccessConfig = config;
  return config;
}
