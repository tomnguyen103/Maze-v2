import { resolveStorage } from "./storage-safe.js";

const DEMO_ACCESS_KEY = "echo-maze:demo-access:v1";

/** @typedef {{ getItem: (key: string) => string | null, setItem: (key: string, value: string) => void, removeItem?: (key: string) => void }} DemoAccessStorage */

/** @param {DemoAccessStorage} [storage] */
export function hasCompletedGuestDemo(storage) {
  const resolvedStorage = resolveStorage(storage);
  try {
    const value = resolvedStorage?.getItem(DEMO_ACCESS_KEY);
    if (!value) {
      return false;
    }
    const record = /** @type {unknown} */ (JSON.parse(value));
    return (
      Boolean(record) &&
      typeof record === "object" &&
      /** @type {{ version?: unknown, completed?: unknown }} */ (record).version === 1 &&
      /** @type {{ completed?: unknown }} */ (record).completed === true
    );
  } catch {
    return false;
  }
}

/** @param {boolean} authenticated @param {DemoAccessStorage} [storage] */
export function requiresDemoAccount(authenticated, storage) {
  return !authenticated && hasCompletedGuestDemo(storage);
}

/** @param {DemoAccessStorage} [storage] */
export function markGuestDemoComplete(storage) {
  saveGuestDemoRecord(resolveStorage(storage), false);
}

/** @param {DemoAccessStorage} [storage] */
export function markGuestDemoPendingAuthentication(storage) {
  const target = resolveStorage(storage);
  if (target && !hasCompletedGuestDemo(target)) saveGuestDemoRecord(target, true);
}

/** @param {DemoAccessStorage} [storage] */
export function clearPendingGuestDemo(storage) {
  const resolvedStorage = resolveStorage(storage);
  try {
    const value = resolvedStorage?.getItem(DEMO_ACCESS_KEY);
    if (!value) {
      return;
    }
    const record = /** @type {unknown} */ (JSON.parse(value));
    if (
      Boolean(record) &&
      typeof record === "object" &&
      /** @type {{ version?: unknown, completed?: unknown, pendingAuthentication?: unknown }} */ (record).version === 1 &&
      /** @type {{ completed?: unknown, pendingAuthentication?: unknown }} */ (record).completed === true &&
      /** @type {{ pendingAuthentication?: unknown }} */ (record).pendingAuthentication === true
    ) {
      resolvedStorage?.removeItem?.(DEMO_ACCESS_KEY);
    }
  } catch {
    // Storage failures must not break the guest completion flow.
  }
}

/** @param {DemoAccessStorage | null | undefined} storage @param {boolean} pendingAuthentication */
function saveGuestDemoRecord(storage, pendingAuthentication) {
  try {
    storage?.setItem(
      DEMO_ACCESS_KEY,
      JSON.stringify({
        version: 1,
        completed: true,
        pendingAuthentication
      })
    );
  } catch {
    // Storage failures must not break the guest completion flow.
  }
}
