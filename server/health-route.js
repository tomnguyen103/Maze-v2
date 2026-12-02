import { URL } from "node:url";
import { methodNotAllowed, sendJson, setRetryAfter } from "./http-retry.js";

export const HEALTH_PATH = "/api/health";
export const READY_PATH = "/api/ready";

/** @param {string} pathname */
export function isHealthPath(pathname) {
  return pathname === HEALTH_PATH || pathname === READY_PATH;
}

/**
 * Bounded: a dependency that accepts the call but stalls must surface as a
 * failure, not hold the endpoint open until the platform timeout.
 *
 * @template T
 * @param {() => Promise<T>} task
 * @param {number} timeoutMs
 * @returns {Promise<T>}
 */
function withTimeout(task, timeoutMs) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  return Promise.race([
    task(),
    new Promise((_resolve, reject) => {
      timer = setTimeout(
        () => reject(new Error("readiness check timed out")),
        timeoutMs
      );
      timer.unref?.();
    })
  ]).finally(() => clearTimeout(timer));
}

/**
 * Liveness and readiness. Liveness touches nothing — it answers "the process
 * runs". Readiness names each dependency separately so an operator can read
 * WHICH one is down from the response instead of guessing.
 *
 * @param {{
 *   version: string,
 *   checkDatabase: (() => Promise<unknown>) | null,
 *   stripeConfigured: boolean,
 *   clerkConfigured: boolean,
 *   countUnclassifiedPurchases?: (() => Promise<number>) | null,
 *   checkTimeoutMs?: number
 * }} dependencies
 */
export function createHealthHandler({
  version,
  checkDatabase,
  stripeConfigured,
  clerkConfigured,
  countUnclassifiedPurchases = null,
  checkTimeoutMs = 3000
}) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} [next]
   */
  return async function healthHandler(request, response, next) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!isHealthPath(pathname)) {
      next?.();
      return;
    }
    if (request.method !== "GET") {
      methodNotAllowed(response, "GET", "Use GET for health checks.");
      return;
    }
    if (pathname === HEALTH_PATH) {
      sendJson(response, 200, { status: "ok", version });
      return;
    }
    /** @type {"ok" | "failed" | "unconfigured"} */
    let database = "unconfigured";
    if (checkDatabase) {
      try {
        await withTimeout(checkDatabase, checkTimeoutMs);
        database = "ok";
      } catch {
        // The failure reason may quote connection details; the per-check
        // status is all an operator needs from this endpoint.
        database = "failed";
      }
    }
    /** @type {"ok" | "failed" | "unconfigured"} */
    let stripe = stripeConfigured ? "ok" : "unconfigured";
    if (stripe === "ok" && countUnclassifiedPurchases) {
      try {
        // Live readiness waits until every purchase carries a Billing Mode.
        // The body names neither the count nor the mode.
        const unclassified = await withTimeout(
          countUnclassifiedPurchases,
          checkTimeoutMs
        );
        if (unclassified > 0) {
          stripe = "failed";
        }
      } catch {
        stripe = "failed";
      }
    }
    const checks = {
      database,
      stripe,
      clerk: clerkConfigured ? "ok" : "unconfigured"
    };
    const ready = Object.values(checks).every((check) => check === "ok");
    if (!ready) setRetryAfter(response, 503);
    sendJson(response, ready ? 200 : 503, {
      status: ready ? "ready" : "unavailable",
      version,
      checks
    });
  };
}
