import { campaignCodeFor } from "../../shared/campaign-codes.js";

const SENT_KEY = "echo-maze-visit-sent";
const PENDING_KEY = "echo-maze-visit-pending";
const PENDING_TTL_MS = 10_000;
/** @type {WeakSet<Storage>} */
const IN_FLIGHT_STORAGES = new WeakSet();

/**
 * Counts one adult offer visit per tab session. The beacon sends only an
 * allowlisted Campaign Code from `?c=`, so the raw link value stays in the
 * browser. Every failure is silent: the landing page never waits on it.
 *
 * @param {{
 *   location?: { search: string },
 *   navigator?: { webdriver?: boolean },
 *   sessionStorage?: Storage,
 *   fetch?: typeof globalThis.fetch
 * }} [environment]
 */
export function sendVisitBeacon(environment = globalThis) {
  try {
    // An automated browser is not a visitor.
    if (environment.navigator?.webdriver) return;
    const storage = environment.sessionStorage;
    if (!storage || storage.getItem(SENT_KEY) || IN_FLIGHT_STORAGES.has(storage)) {
      return;
    }
    const pendingAt = Number(storage.getItem(PENDING_KEY) || 0);
    if (pendingAt > 0 && Date.now() - pendingAt < PENDING_TTL_MS) {
      return;
    }
    const campaign = campaignCodeFor(
      new URLSearchParams(environment.location?.search ?? "").get("c")
    );
    const request = environment.fetch?.("/api/access/visit", {
      body: JSON.stringify({ campaign }),
      headers: { "content-type": "application/json" },
      keepalive: true,
      method: "POST"
    });
    if (!request) return;
    IN_FLIGHT_STORAGES.add(storage);
    storage.setItem(PENDING_KEY, String(Date.now()));
    void request
      .then((response) => {
        if (response?.ok) {
          try {
            storage.setItem(SENT_KEY, "1");
          } catch {
            // Blocked storage means no count, never a broken page.
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        IN_FLIGHT_STORAGES.delete(storage);
        try {
          if (typeof storage.removeItem === "function") {
            storage.removeItem(PENDING_KEY);
          } else {
            storage.setItem(PENDING_KEY, "");
          }
        } catch {
          // Blocked storage means no count, never a broken page.
        }
      });
  } catch {
    // Blocked storage means no count, never a broken page.
  }
}
