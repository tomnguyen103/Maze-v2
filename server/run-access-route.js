import { URL } from "node:url";
import {
  dailyVersion,
  loadRulesetGeneration2Config
} from "./ruleset-generation-2.js";
import { utcDateKey } from "../src/game/daily-labyrinth.js";
import { campaignCodeFor } from "../shared/campaign-codes.js";
import { sendRateLimited } from "./rate-limit-request.js";
import { setRetryAfter } from "./http-retry.js";
import { answerDeletedUser } from "./deleted-user-guard.js";
import { RunAccessConflictError } from "./run-access-store.js";
import { safeErrorName } from "./safe-error-log.js";

const MAX_BODY_BYTES = 4 * 1024;
const RUN_ID_PATTERN = /^[a-zA-Z0-9_-]{12,128}$/;
export const ACCESS_PATHS = new Set([
  "/api/access",
  "/api/access/config",
  "/api/access/guest-runs",
  "/api/access/runs",
  "/api/access/visit"
]);

// A crawler, a link preview or a headless browser is not a visit. An empty
// user agent counts as a bot too. A Cubot phone is a browser.
const BOT_USER_AGENT =
  /(?<!cu)bot(?![a-z])|crawl|spider|slurp|preview|facebookexternalhit|headless|lighthouse|phantomjs|inspectiontool|mediapartners|monitor|pinger|pingdom|health-?check|curl|wget|python|node-fetch|axios|okhttp|go-http-client|^$/i;

/** @param {import("node:http").ServerResponse} response */
function noStore(response) {
  response.setHeader("cache-control", "no-store");
}

/**
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function sendJson(response, status, body) {
  response.statusCode = status;
  setRetryAfter(response, status);
  response.setHeader("content-type", "application/json; charset=utf-8");
  noStore(response);
  response.end(JSON.stringify(body));
}

/** A caller-supplied Run request this module can name a problem with. */
export class RunAccessInputError extends Error {}

/**
 * @param {unknown} value
 * @returns {{
 *   runId: string,
 *   seed: string,
 *   levelId: "bright-start" | "trail-scout" | "maze-master",
 *   labyrinthNumber: number
 * }}
 */
export function validateRunRequest(value) {
  const run =
    value && typeof value === "object"
      ? /** @type {Record<string, unknown>} */ (value)
      : {};
  const runId = run.runId;
  if (typeof runId !== "string" || !RUN_ID_PATTERN.test(runId)) {
    throw new RunAccessInputError("Run id must be 12-128 letters, numbers, dashes, or underscores.");
  }
  if (
    typeof run.seed !== "string" ||
    !/^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(run.seed) ||
    run.seed.length > 24
  ) {
    throw new RunAccessInputError("Run seed is invalid.");
  }
  if (
    run.levelId !== "bright-start" &&
    run.levelId !== "trail-scout" &&
    run.levelId !== "maze-master"
  ) {
    throw new RunAccessInputError("Quest Level is invalid.");
  }
  if (
    !Number.isInteger(run.labyrinthNumber) ||
    Number(run.labyrinthNumber) < 1 ||
    Number(run.labyrinthNumber) > 20
  ) {
    throw new RunAccessInputError("Labyrinth Number is invalid.");
  }
  return {
    runId,
    seed: run.seed,
    levelId: run.levelId,
    labyrinthNumber: Number(run.labyrinthNumber)
  };
}

/** @param {import("node:http").IncomingMessage} request */
async function readJsonBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw new RunAccessInputError("Request body is too large.");
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new RunAccessInputError("Request body must be valid JSON.");
  }
  return parsed;
}

/** @param {import("node:http").IncomingMessage} request */
async function readRunRequest(request) {
  return validateRunRequest(await readJsonBody(request));
}

/**
 * @param {{
 *   store: {
 *     getAccess: (userId: string) => Promise<{
 *       freeRunsRemaining: number,
 *       state: string
 *     }>,
 *     authorizeRun: (userId: string, run: {
 *       runId: string,
 *       seed: string,
 *       levelId: string,
 *       labyrinthNumber: number
 *     }) => Promise<{
 *       allowed: boolean,
 *       duplicate: boolean,
 *       freeRunsRemaining: number,
 *       state: string
 *     }>
 *   },
 *   guestStore?: {
 *     authorizeGuestRun: (
 *       addressHash: string,
 *       run: {
 *         runId: string,
 *         seed: string,
 *         levelId: string,
 *         labyrinthNumber: number
 *       }
 *     ) => Promise<{
 *       allowed: boolean,
 *       duplicate: boolean,
 *       freeRunsRemaining: number,
 *       state: string
 *     }>
 *     admittedGuestRun?: (
 *       addressHash: string,
 *       run: {
 *         runId: string,
 *         seed: string,
 *         levelId: string,
 *         labyrinthNumber: number
 *       }
 *     ) => Promise<{
 *       allowed: boolean,
 *       duplicate: boolean,
 *       freeRunsRemaining: number,
 *       state: string
 *     } | null>
 *   },
 *   addressHashFor?: (
 *     request: import("node:http").IncomingMessage
 *   ) => string | null,
 *   getUserId: (
 *     request: import("node:http").IncomingMessage
 *   ) => string | null | Promise<string | null>,
 *   enforcementEnabled?: boolean,
 *   funnelStore?: { recordVisit: (campaign: string) => Promise<void> },
 *   guestDemoEnforcementEnabled?: boolean,
 *   rateLimit?: import("./rate-limit-request.js").RateLimit,
 *   recordEvent?: (
 *     eventName: string,
 *     fields: Record<string, unknown>
 *   ) => void,
 *   recordAudit?: import("./audit.js").RecordAudit,
 *   now?: () => Date,
 *   rulesetGeneration2?: {
 *     config: import("./ruleset-generation-2.js").RulesetGeneration2Config,
 *     gate: { offer: () => Promise<import("./ruleset-generation-2.js").GateState> }
 *   }
 * }} dependencies
 */
export function createRunAccessHandler({
  store,
  guestStore = undefined,
  addressHashFor = () => null,
  getUserId,
  enforcementEnabled = false,
  funnelStore = undefined,
  guestDemoEnforcementEnabled = false,
  rateLimit = async () => ({
    allowed: true,
    degraded: true,
    limit: 0,
    remaining: 0,
    retryAfterSeconds: 0
  }),
  recordEvent = () => {},
  recordAudit = async () => {},
  now = () => new Date(),
  rulesetGeneration2 = {
    config: loadRulesetGeneration2Config(),
    // No database here, so the start check cannot read: Offer stays off.
    gate: { offer: async () => "off" }
  }
}) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} next
   */
  return async function runAccessHandler(request, response, next) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!ACCESS_PATHS.has(pathname)) {
      next?.();
      return;
    }

    try {
      if (pathname === "/api/access/config") {
        if (request.method !== "GET") {
          response.setHeader("allow", "GET");
          sendJson(response, 405, {
            error: "Use GET for Run Access configuration."
          });
          return;
        }
        const dailyDate = utcDateKey(now());
        sendJson(response, 200, {
          enforcementEnabled,
          guestDemoEnforcementEnabled,
          // Only "on" starts a Run on generation 2; "unknown" never fails the read.
          rulesetGeneration:
            (await rulesetGeneration2.gate.offer()) === "on" ? 2 : 1,
          dailyVersion: dailyVersion(dailyDate, rulesetGeneration2.config),
          dailyDate
        });
        return;
      }
      if (pathname === "/api/access/visit") {
        if (request.method !== "POST") {
          response.setHeader("allow", "POST");
          sendJson(response, 405, { error: "Use POST to count a visit." });
          return;
        }
        const limitDecision = await rateLimit("access.visit", request, null);
        if (!limitDecision.allowed) {
          sendRateLimited(
            response,
            limitDecision,
            "Too many visits were sent. Try again shortly."
          );
          return;
        }
        const body = await readJsonBody(request);
        const userAgent = request.headers["user-agent"] ?? "";
        // An unmetered request has no rate budget, so it counts nothing.
        if (
          funnelStore &&
          !limitDecision.degraded &&
          !BOT_USER_AGENT.test(userAgent)
        ) {
          const campaign = campaignCodeFor(
            body && typeof body === "object"
              ? /** @type {Record<string, unknown>} */ (body).campaign
              : undefined
          );
          try {
            await funnelStore.recordVisit(campaign);
          } catch (error) {
            // A lost visit count never fails the landing page.
            console.error("[access] visit count failed", {
              name: safeErrorName(error)
            });
          }
        }
        response.statusCode = 204;
        noStore(response);
        response.end();
        return;
      }
      if (pathname === "/api/access/guest-runs") {
        if (request.method !== "POST") {
          response.setHeader("allow", "POST");
          sendJson(response, 405, {
            error: "Use POST to start a guest Run."
          });
          return;
        }
        const runRequest = await readRunRequest(request);
        const addressHash = addressHashFor(request);
        if (guestDemoEnforcementEnabled) {
          const limitDecision = await rateLimit(
            "guest-run.start",
            request,
            null
          );
          if (!limitDecision.allowed) {
            if (
              guestStore &&
              addressHash &&
              typeof guestStore.admittedGuestRun === "function"
            ) {
              try {
                const admitted = await guestStore.admittedGuestRun(
                  addressHash,
                  runRequest
                );
                if (admitted) {
                  recordEvent("guest_demo_access_decision", {
                    degraded: false,
                    duplicate: true,
                    enforcementEnabled: true,
                    metered: true,
                    outcome: "admitted"
                  });
                  sendJson(response, 200, {
                    ...admitted,
                    degraded: false,
                    guestDemoEnforcementEnabled: true,
                    metered: true
                  });
                  return;
                }
              } catch {
                // A throttle remains protective if the optional read-only
                // idempotency lookup is unavailable.
              }
            }
            sendRateLimited(
              response,
              limitDecision,
              "Too many guest Runs were started. Try again shortly."
            );
            return;
          }
        }
        let metered = false;
        let degraded = false;
        let result;
        if (guestDemoEnforcementEnabled && guestStore && addressHash) {
          try {
            result = await guestStore.authorizeGuestRun(
              addressHash,
              runRequest
            );
            metered = true;
          } catch (error) {
            // The demo boundary must never make the game unavailable. If
            // either durable auditing or the counter store is down, admit the
            // Run without claiming it was metered — but say what failed. A
            // silent fail-open is indistinguishable from a store that is
            // simply not configured, and `degraded: true` alone cannot tell
            // an operator which.
            console.error("[access] guest metering failed open", {
              name: safeErrorName(error)
            });
            degraded = true;
            result = guestDemoFallback();
          }
          if (metered && result.allowed && !result.duplicate) {
            try {
              await recordAudit(request, {
                action: "guest_run_access.decision",
                resource: { type: "guest_run_access" },
                after: {
                  allowed: true,
                  labyrinthNumber: runRequest.labyrinthNumber,
                  levelId: runRequest.levelId
                }
              });
            } catch {
              // Production auditing already reports and swallows append
              // failures. Keep the public fallback true for injected auditors
              // that do throw.
            }
          }
        } else {
          result = guestDemoFallback();
        }
        recordEvent("guest_demo_access_decision", {
          degraded,
          duplicate: result.duplicate,
          enforcementEnabled: guestDemoEnforcementEnabled,
          metered,
          outcome: degraded
            ? "degraded"
            : metered
              ? result.allowed
                ? "admitted"
                : "blocked"
              : "unmetered"
        });
        sendJson(response, 200, {
          ...result,
          degraded,
          guestDemoEnforcementEnabled,
          metered
        });
        return;
      }
      const userId = await getUserId(request);
      if (!userId) {
        sendJson(response, 401, { error: "Sign in to continue." });
        return;
      }

      if (pathname === "/api/access") {
        if (request.method !== "GET") {
          response.setHeader("allow", "GET");
          sendJson(response, 405, { error: "Use GET for Run Access." });
          return;
        }
        sendJson(response, 200, {
          ...(await store.getAccess(userId)),
          enforcementEnabled
        });
        return;
      }

      if (request.method !== "POST") {
        response.setHeader("allow", "POST");
        sendJson(response, 405, { error: "Use POST to start a Run." });
        return;
      }
      // One meter for every entry path, enforced or not (B-116). A decision
      // that is both refused and degraded means the counter store is down: the
      // start fails closed with no grant written (B-119).
      const limitDecision = await rateLimit("run.start", request, userId);
      if (!limitDecision.allowed) {
        if (limitDecision.degraded) {
          sendJson(response, 503, {
            error: "Run access could not be checked. Try again."
          });
        } else {
          sendRateLimited(
            response,
            limitDecision,
            "Too many Runs were started. Try again shortly."
          );
        }
        return;
      }
      const runRequest = await readRunRequest(request);
      const result = enforcementEnabled
        ? await store.authorizeRun(userId, runRequest)
        : {
            ...(await store.getAccess(userId)),
            allowed: true,
            duplicate: false
          };
      recordEvent("run_access_decision", {
        accessState: result.state,
        duplicate: result.duplicate,
        enforcementEnabled,
        outcome: enforcementEnabled
          ? result.allowed
            ? "admitted"
            : "blocked"
          : "unmetered"
      });
      // Only the enforced path changes state. With enforcement off the request
      // reads current access and grants nothing, so there is nothing to audit.
      if (enforcementEnabled) {
        await recordAudit(request, {
          actorId: userId,
          action: "run_access.decision",
          resource: { type: "run_access_grant", id: runRequest.runId },
          after: {
            allowed: result.allowed,
            duplicate: result.duplicate,
            labyrinthNumber: runRequest.labyrinthNumber,
            levelId: runRequest.levelId,
            state: result.state
          }
        });
      }
      sendJson(response, 200, { ...result, enforcementEnabled });
    } catch (error) {
      if (error instanceof RunAccessInputError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      if (answerDeletedUser(error, response)) {
        return;
      }
      if (error instanceof RunAccessConflictError) {
        sendJson(response, 409, { error: error.message });
        return;
      }
      console.error("[access] API request failed");
      recordEvent("run_access_error", { category: "temporary" });
      sendJson(response, 503, {
        error: "Run access could not be checked. Try again."
      });
    }
  };
}

function guestDemoFallback() {
  return {
    allowed: true,
    duplicate: false,
    freeRunsRemaining: 0,
    state: "guest-demo"
  };
}
