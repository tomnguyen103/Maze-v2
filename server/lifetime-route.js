import {
  LifetimeVerificationError,
  LifetimeWebhookVerificationError
} from "./lifetime-domain.js";
import { answerDeletedUser } from "./deleted-user-guard.js";
import {
  methodNotAllowed,
  readJsonBody,
  readRawBody,
  sendJson
} from "./http-retry.js";
import { LifetimeOwnershipError } from "./lifetime-service.js";
import { safeErrorName } from "./safe-error-log.js";
import { SYSTEM_ACTORS } from "./audit.js";
import { UNMETERED } from "./rate-limit-config.js";
import { enforceRateLimit } from "./rate-limit-request.js";

export const LIFETIME_PATHS = new Set([
  "/api/lifetime-checkout",
  "/api/lifetime-confirm",
  "/api/stripe-webhook"
]);

class LifetimeInputError extends Error {
  /** @param {string} message @param {number} [status=400] */
  constructor(message, status = 400) {
    super(message);
    this.name = "LifetimeInputError";
    this.status = status;
  }
}

/**
 * @param {{
 *   getUserId: (request: import("node:http").IncomingMessage) => string | null,
 *   service: {
 *     confirmCheckout: (userId: string, sessionId: string) => Promise<Record<string, unknown>>,
 *     createCheckout: (userId: string) => Promise<Record<string, unknown>>,
 *     processWebhook: (rawBody: Buffer, signature: string) => Promise<Record<string, unknown>>,
 *     verifyWebhook?: (rawBody: Buffer, signature: string) => Promise<unknown>,
 *     processVerifiedWebhook?: (verified: unknown) => Promise<Record<string, unknown>>
 *   },
 *   recordAudit?: import("./audit.js").RecordAudit,
 *   rateLimit?: import("./rate-limit-request.js").RateLimit,
 *   checkoutOpen?: (userId: string) => boolean,
 *   inbox?: {
 *     receive: (delivery: {
 *       provider: "stripe",
 *       eventId: string,
 *       eventType: string,
 *       payload: unknown
 *     }) => Promise<{ duplicate: boolean, processed: boolean }>
 *   } | null
 * }} dependencies
 */
export function createLifetimeHandler({
  getUserId,
  service,
  recordAudit = async () => {},
  rateLimit = async () => UNMETERED,
  // Fail closed: a caller that passes no gate opens Checkout to nobody.
  checkoutOpen = () => false,
  inbox = null
}) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} next
   */
  return async function lifetimeHandler(
    request,
    response,
    next = undefined
  ) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!LIFETIME_PATHS.has(pathname)) {
      next?.();
      return;
    }
    if (request.method !== "POST") {
      methodNotAllowed(response, "POST", "Method not allowed.");
      return;
    }
    if (pathname === "/api/stripe-webhook") {
      await handleWebhook(request, response);
      return;
    }
    const userId = getUserId(request);
    if (!userId) {
      sendJson(response, 401, { error: "Sign in to continue." });
      return;
    }
    if (pathname === "/api/lifetime-checkout" && !checkoutOpen(userId)) {
      sendJson(response, 403, {
        error: "Lifetime Membership is not on sale yet.",
        code: "checkout_closed"
      });
      return;
    }
    try {
      if (pathname === "/api/lifetime-checkout") {
        if (
          !(await enforceRateLimit(
            rateLimit,
            "lifetime.checkout",
            request,
            userId,
            response,
            "Too many Checkout attempts. Try again shortly."
          ))
        ) {
          return;
        }
        const body = await readJsonBody(request, {
          maxBytes: 4096,
          allowEmpty: true,
          requireObject: true,
          ErrorClass: LifetimeInputError
        });
        if (Object.keys(body).length > 0) {
          throw new LifetimeInputError(
            "Checkout does not accept commercial fields."
          );
        }
        const checkout = await service.createCheckout(userId);
        await recordAudit(request, {
          actorId: userId,
          action: "lifetime.checkout",
          resource: {
            type: "lifetime_purchase",
            id: String(checkout.purchaseId ?? userId)
          },
          after: { state: checkout.state ?? null }
        });
        sendJson(response, 200, checkout);
        return;
      }
      if (
        !(await enforceRateLimit(
          rateLimit,
          "lifetime.confirm",
          request,
          userId,
          response,
          "Too many confirmation attempts. Try again shortly."
        ))
      ) {
        return;
      }
      const body = await readJsonBody(request, {
        maxBytes: 4096,
        requireObject: true,
        ErrorClass: LifetimeInputError
      });
      if (
        Object.keys(body).length !== 1 ||
        !validSessionId(body.sessionId)
      ) {
        throw new LifetimeInputError(
          "A valid Checkout Session is required."
        );
      }
      const confirmation = await service.confirmCheckout(
        userId,
        String(body.sessionId)
      );
      await recordAudit(request, {
        actorId: userId,
        action: "lifetime.confirm",
        resource: {
          type: "lifetime_purchase",
          id: String(confirmation.purchaseId ?? userId)
        },
        after: {
          outcome: confirmation.outcome ?? null,
          state: confirmation.state ?? null
        }
      });
      sendJson(response, 200, confirmation);
    } catch (error) {
      if (answerDeletedUser(error, response)) {
        return;
      }
      if (error instanceof LifetimeInputError) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      if (error instanceof LifetimeOwnershipError) {
        sendJson(response, 403, { error: "Checkout ownership was not verified." });
        return;
      }
      if (error instanceof LifetimeVerificationError) {
        sendJson(response, 400, { error: "Payment was not verified." });
        return;
      }
      console.error("[lifetime] browser request failed", {
        name: safeErrorName(error)
      });
      sendJson(response, 503, {
        error: "Lifetime Membership is unavailable. Your progress is safe."
      });
    }
  };

  /**
   * Verify first, store second, process third. A crash between storing and
   * processing leaves a retryable row; a crash before storing leaves nothing,
   * which is correct because the provider will redeliver.
   *
   * @param {Buffer} rawBody
   * @param {string} signature
   */
  async function receiveThroughInbox(rawBody, signature) {
    if (!inbox || !service.verifyWebhook || !service.processVerifiedWebhook) {
      return service.processWebhook(rawBody, signature);
    }
    const verified = /** @type {Record<string, unknown>} */ (
      await service.verifyWebhook(rawBody, signature)
    );
    const eventId = typeof verified.id === "string" ? verified.id : "";
    const eventType = typeof verified.type === "string" ? verified.type : "";
    if (!eventId || !eventType) {
      // A verified Stripe event always carries both. Without them there is no
      // key to deduplicate on, so fall back rather than store an unkeyed row.
      return service.processVerifiedWebhook(verified);
    }
    const outcome = await inbox.receive({
      provider: "stripe",
      eventId,
      eventType,
      payload: verified
    });
    return {
      eventType,
      // processEvent already wrote the audit row for this delivery, and it
      // writes the same row on the retry path. Auditing again here would double
      // every inline delivery and still leave retries single-counted.
      audited: true,
      outcome: outcome.duplicate
        ? "duplicate"
        : outcome.processed
          ? "processed"
          : "deferred"
    };
  }

  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   */
  async function handleWebhook(request, response) {
    const signature = request.headers["stripe-signature"];
    if (typeof signature !== "string" || !signature) {
      sendJson(response, 400, { error: "Webhook rejected." });
      return;
    }
    try {
      const rawBody = await readRawBody(request, {
        maxBytes: 512 * 1024,
        checkContentLength: true,
        tooLargeStatus: 413,
        ErrorClass: LifetimeInputError
      });
      const result = inbox
        ? await receiveThroughInbox(rawBody, signature)
        : await service.processWebhook(rawBody, signature);
      if (result.audited !== true) {
        await recordAudit(request, {
          actorId: SYSTEM_ACTORS.stripe,
          actorRole: "system",
          action: "lifetime.webhook",
          resource: {
            type: "lifetime_purchase",
            id: result.purchaseId ? String(result.purchaseId) : null
          },
          after: {
            eventType: result.eventType ?? null,
            outcome: result.outcome ?? null
          }
        });
      }
      sendJson(response, 200, { received: true });
    } catch (error) {
      if (error instanceof LifetimeInputError) {
        sendJson(response, error.status === 413 ? 413 : 400, {
          error:
            error.status === 413
              ? "Webhook payload is too large."
              : "Webhook rejected."
        });
        return;
      }
      if (error instanceof LifetimeWebhookVerificationError) {
        sendJson(response, 400, { error: "Webhook rejected." });
        return;
      }
      console.error("[lifetime] webhook processing failed", {
        name: safeErrorName(error)
      });
      sendJson(response, 503, { error: "Webhook unavailable." });
    }
  }
}

/** @param {unknown} value */
function validSessionId(value) {
  return (
    typeof value === "string" &&
    /^cs_[A-Za-z0-9_]{6,255}$/.test(value)
  );
}
