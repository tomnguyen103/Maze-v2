/**
 * Pinned Stripe SDK options: keep API version explicit across SDK upgrades and
 * bound network latency below Vercel function timeouts.
 */
export const STRIPE_CLIENT_OPTIONS = Object.freeze({
  apiVersion: /** @type {const} */ ("2026-06-24.dahlia"),
  timeout: 10_000,
  maxNetworkRetries: 1
});

/**
 * Stripe, imported the first time a route actually needs it.
 *
 * `server/player-api.js` composes every route in this API, and eleven of the
 * twelve Vercel functions import it. A static `import Stripe from "stripe"`
 * at the top of that module meant all eleven paid a measured 90.20 ms for the
 * SDK on every cold start — the Scoreboard, the Runs, the health check —
 * while only the Lifetime and Class Expedition routes ever use it.
 *
 * The client is built once per process and reused, so the cost lands on the
 * first checkout or webhook rather than on everything.
 *
 * @param {string} secretKey
 * @param {{ loadStripe?: () => Promise<{ default: typeof import("stripe").default }> }} [options]
 * @returns {() => Promise<import("stripe").default>}
 */
export function createLazyStripe(
  secretKey,
  { loadStripe = () => import("stripe") } = {}
) {
  /** @type {Promise<import("stripe").default> | null} */
  let client = null;
  return () => {
    if (!client) {
      const pending = loadStripe()
        .then(
          ({ default: Stripe }) => new Stripe(secretKey, STRIPE_CLIENT_OPTIONS)
        )
        .catch((error) => {
          if (client === pending) {
            client = null;
          }
          throw error;
        });
      client = pending;
    }
    return client;
  };
}

/** @param {unknown} value */
export function providerId(value) {
  if (typeof value === "string" && value.length > 0) {
    return value;
  }
  if (value && typeof value === "object") {
    const id = Reflect.get(value, "id");
    if (typeof id === "string" && id.length > 0) {
      return id;
    }
  }
  return null;
}

/** @param {string} value */
export function safeHostname(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.hostname : "";
  } catch {
    return "";
  }
}
