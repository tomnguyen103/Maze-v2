import { randomUUID } from "node:crypto";
import { normalizeLifetimeProviderEvent } from "./lifetime-domain.js";
import { safeErrorName } from "./safe-error-log.js";
import { providerId, safeHostname } from "./stripe-client.js";

const EXPEDITION_PURCHASE_KIND = "class_expedition_license";

class ExpeditionBillingError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "ExpeditionBillingError";
  }
}

/**
 * Class Expedition License billing. Mirrors the Lifetime Stripe architecture:
 * structural test-mode gates, server-side product identity, per-purchase
 * idempotency keys, and store-then-process webhook handling. No USD amount is
 * a code constant — the ledger records what the environment-configured test
 * price charged, and no price is proposed before the documented cost model.
 *
 * @param {{
 *   appOrigin: string,
 *   basePriceId: string,
 *   extensionPriceId: string,
 *   getStripe: () => Promise<any>,
 *   store: {
 *     reserveLicense: (
 *       sponsorUserId: string,
 *       input: {
 *         purchaseId: string,
 *         expeditionId: string,
 *         classroomId: string,
 *         kind: "base" | "extension",
 *         priceId: string
 *       }
 *     ) => Promise<unknown>,
 *     activateLicense: (input: {
 *       purchaseId: string,
 *       checkoutSessionId: string,
 *       paymentIntentId: string,
 *       amount: number,
 *       currency: string,
 *       eventCreated: number
 *     }) => Promise<unknown>,
 *     transitionLicense: (
 *       purchaseId: string,
 *       status: "paid" | "refunded" | "disputed" | "expired" | "failed",
 *       eventCreated: number
 *     ) => Promise<unknown>
 *   },
 *   createId?: () => string,
 *   onReleaseFailure?: (details: { name: string }) => void
 * }} dependencies
 */
export function createClassExpeditionBilling({
  appOrigin,
  basePriceId,
  extensionPriceId,
  getStripe,
  store,
  createId = randomUUID,
  onReleaseFailure = (details) =>
    console.error("[class-expedition-billing] license release failed", details)
}) {
  // ownsEvent resolves a PaymentIntent purely to answer "is this mine?", and
  // the refund/dispute branch then resolves the same one again. Because the
  // webhook dispatcher asks this service first, that second lookup put every
  // Lifetime refund webhook behind two live Stripe calls as well. One bounded
  // cache of the resolved purchase makes it one call per PaymentIntent; the
  // metadata a PaymentIntent carries does not change under us.
  const PURCHASE_CACHE_LIMIT = 256;
  /** @type {Map<string, { purchaseId: string } | null>} */
  const purchaseByPaymentIntent = new Map();
  /**
   * Single-delivery handoff of an expanded PaymentIntent fetched during
   * ownsEvent for a refund webhook so processVerifiedEvent avoids a duplicate
   * Stripe read without caching charge snapshots across deliveries.
   *
   * @type {Map<string, unknown>}
   */
  const expandedRefundIntentByEventId = new Map();

  /**
   * @param {string} eventId
   * @param {unknown} intent
   */
  function stashExpandedRefundIntent(eventId, intent) {
    if (!eventId) return;
    if (expandedRefundIntentByEventId.size >= 256) {
      const oldestKey = expandedRefundIntentByEventId.keys().next().value;
      if (oldestKey !== undefined) {
        expandedRefundIntentByEventId.delete(oldestKey);
      }
    }
    expandedRefundIntentByEventId.set(eventId, intent);
  }

  /**
   * @param {string} paymentIntentId
   * @param {unknown} intent
   */
  function cachePurchaseFromIntent(paymentIntentId, intent) {
    if (
      intent &&
      typeof intent === "object" &&
      Reflect.get(intent, "livemode") === true
    ) {
      return null;
    }
    const metadata = objectMetadata(intent);
    const purchaseId =
      metadata?.purchase_kind === EXPEDITION_PURCHASE_KIND
        ? String(metadata.purchase_id ?? "")
        : "";
    const purchase = purchaseId ? { purchaseId } : null;
    if (purchaseByPaymentIntent.size >= PURCHASE_CACHE_LIMIT) {
      const oldest = purchaseByPaymentIntent.keys().next().value;
      if (oldest !== undefined) {
        purchaseByPaymentIntent.delete(oldest);
      }
    }
    purchaseByPaymentIntent.set(paymentIntentId, purchase);
    return purchase;
  }

  /** @param {string} paymentIntentId */
  async function purchaseFromPaymentIntent(paymentIntentId) {
    if (purchaseByPaymentIntent.has(paymentIntentId)) {
      return purchaseByPaymentIntent.get(paymentIntentId) ?? null;
    }
    const intent = await (await getStripe()).paymentIntents.retrieve(paymentIntentId);
    return cachePurchaseFromIntent(paymentIntentId, intent);
  }

  return {
    /**
     * @param {{
     *   userId: string,
     *   classroomId: string,
     *   expeditionId: string,
     *   kind: "base" | "extension"
     * }} purchase
     */
    async createLicenseCheckout({ userId, classroomId, expeditionId, kind }) {
      const priceId = kind === "base" ? basePriceId : extensionPriceId;
      const purchaseId = createId();
      await store.reserveLicense(userId, {
        purchaseId,
        expeditionId,
        classroomId,
        kind,
        priceId
      });
      const metadata = {
        purchase_kind: EXPEDITION_PURCHASE_KIND,
        purchase_id: purchaseId,
        expedition_id: expeditionId,
        license_kind: kind,
        sponsor_user_id: userId
      };
      // The License is already reserved, so every exit from here that is not a
      // usable Checkout URL has to release it. A dangling reservation consumes
      // capacity the Teacher can neither use nor retry out of. The release is
      // recorded at provider timestamp 0 so a genuine later Stripe event for
      // this purchase still supersedes it.
      try {
        const session = await (await getStripe()).checkout.sessions.create(
          {
            allow_promotion_codes: false,
            cancel_url: `${appOrigin}/class?expedition-checkout=canceled`,
            client_reference_id: purchaseId,
            expand: ["line_items.data.price", "payment_intent"],
            line_items: [{ price: priceId, quantity: 1 }],
            metadata,
            mode: "payment",
            payment_intent_data: { metadata },
            success_url:
              `${appOrigin}/class?expedition-checkout=success&session_id={CHECKOUT_SESSION_ID}`
          },
          { idempotencyKey: `echo-maze-expedition:${purchaseId}` }
        );
        const checkoutUrl = String(session.url ?? "");
        if (
          session.livemode === true ||
          session.mode !== "payment" ||
          session.status !== "open" ||
          Number(session.amount_total) <= 0 ||
          safeHostname(checkoutUrl) !== "checkout.stripe.com" ||
          objectMetadata(session)?.purchase_id !== purchaseId
        ) {
          throw new ExpeditionBillingError(
            "Stripe Checkout configuration does not match the Class Expedition License."
          );
        }
        return { checkoutUrl, purchaseId };
      } catch (error) {
        // Releasing is best effort: the original failure is what the Teacher
        // needs to see, and a failed release or logger must not replace it.
        try {
          await store.transitionLicense(purchaseId, "failed", 0);
        } catch (releaseError) {
          try {
            onReleaseFailure({ name: safeErrorName(releaseError) });
          } catch {
            // Keep the original checkout error when reporting throws.
          }
        }
        throw error;
      }
    },

    /**
     * Whether a verified Stripe event belongs to Class Expedition billing.
     * Checkout events carry the purchase kind directly; refund and dispute
     * objects only reference the PaymentIntent, so its metadata decides.
     *
     * @param {unknown} verified
     */
    async ownsEvent(verified) {
      const object = eventObject(verified);
      if (!object) {
        return false;
      }
      const eventType =
        verified && typeof verified === "object"
          ? String(Reflect.get(verified, "type") ?? "")
          : "";
      // A live event is never ours; the PaymentIntent lookup would fail with a test key.
      if (Reflect.get(verified ?? {}, "livemode") === true) {
        return false;
      }
      if (eventType.startsWith("checkout.session.")) {
        return (
          objectMetadata(object)?.purchase_kind === EXPEDITION_PURCHASE_KIND
        );
      }
      const paymentIntentId = providerId(object.payment_intent);
      if (!paymentIntentId) {
        return false;
      }
      if (
        (eventType === "refund.created" || eventType === "refund.updated") &&
        !purchaseByPaymentIntent.has(paymentIntentId)
      ) {
        const eventId =
          verified && typeof verified === "object"
            ? String(Reflect.get(verified, "id") ?? "")
            : "";
        const intent = await (await getStripe()).paymentIntents.retrieve(
          paymentIntentId,
          { expand: ["latest_charge"] }
        );
        const purchase = cachePurchaseFromIntent(paymentIntentId, intent);
        if (purchase && eventId) {
          stashExpandedRefundIntent(eventId, intent);
        }
        return purchase !== null;
      }
      return (await purchaseFromPaymentIntent(paymentIntentId)) !== null;
    },

    /** @param {unknown} verified */
    async processVerifiedEvent(verified) {
      const normalized = normalizeLifetimeProviderEvent(
        /** @type {Parameters<typeof normalizeLifetimeProviderEvent>[0]} */ (
          verified
        )
      );
      if (!normalized) {
        return { outcome: "ignored" };
      }
      if (normalized.livemode === true) {
        throw new ExpeditionBillingError(
          "Class Expedition License billing is restricted to test mode."
        );
      }
      if (normalized.kind === "checkout-paid" && "sessionId" in normalized) {
        const session = await (await getStripe()).checkout.sessions.retrieve(
          normalized.sessionId,
          { expand: ["line_items.data.price", "payment_intent"] }
        );
        const metadata = objectMetadata(session);
        const purchaseId = String(metadata?.purchase_id ?? "");
        if (
          session.livemode === true ||
          session.mode !== "payment" ||
          session.payment_status !== "paid" ||
          session.currency !== "usd" ||
          Number(session.amount_total) <= 0 ||
          metadata?.purchase_kind !== EXPEDITION_PURCHASE_KIND ||
          !purchaseId
        ) {
          throw new ExpeditionBillingError(
            "Checkout Session is not a paid test-mode Class Expedition License."
          );
        }
        await store.activateLicense({
          purchaseId,
          checkoutSessionId: String(session.id ?? ""),
          paymentIntentId: providerId(session.payment_intent) ?? "",
          amount: Number(session.amount_total),
          currency: String(session.currency),
          eventCreated: normalized.eventCreated
        });
        return { outcome: "activated", purchaseId };
      }
      if (normalized.kind === "checkout-closed" && "sessionId" in normalized) {
        const object = eventObject(verified);
        const purchaseId = String(
          objectMetadata(object)?.purchase_id ?? ""
        );
        if (!purchaseId) {
          return { outcome: "ignored" };
        }
        await store.transitionLicense(
          purchaseId,
          "expired",
          normalized.eventCreated
        );
        return { outcome: "expired", purchaseId };
      }
      if ("paymentIntentId" in normalized) {
        if (normalized.kind === "refund") {
          const stashed = normalized.eventId
            ? expandedRefundIntentByEventId.get(normalized.eventId)
            : undefined;
          if (stashed !== undefined) {
            expandedRefundIntentByEventId.delete(normalized.eventId);
          }
          const paymentIntent =
            /** @type {Awaited<ReturnType<Awaited<ReturnType<typeof getStripe>>["paymentIntents"]["retrieve"]>>} */ (
              stashed ??
                (await (await getStripe()).paymentIntents.retrieve(
                  normalized.paymentIntentId,
                  { expand: ["latest_charge"] }
                ))
            );
          if (paymentIntent.livemode === true) {
            throw new ExpeditionBillingError(
              "Class Expedition License billing is restricted to test mode."
            );
          }
          const purchase = cachePurchaseFromIntent(
            normalized.paymentIntentId,
            paymentIntent
          );
          if (!purchase) {
            return { outcome: "ignored" };
          }
          const charge =
            paymentIntent.latest_charge &&
            typeof paymentIntent.latest_charge === "object"
              ? paymentIntent.latest_charge
              : null;
          if (!charge) {
            throw new ExpeditionBillingError(
              "PaymentIntent latest charge is unavailable."
            );
          }
          const amountReceived = Number(paymentIntent.amount_received);
          const amountRefunded = Number(charge.amount_refunded);
          const fullyRefunded =
            charge.refunded === true ||
            (Number.isFinite(amountReceived) &&
              amountReceived > 0 &&
              Number.isFinite(amountRefunded) &&
              amountRefunded >= amountReceived);
          if (!fullyRefunded) {
            return {
              outcome: "ignored",
              reason: "partial_refund",
              purchaseId: purchase.purchaseId
            };
          }
          await store.transitionLicense(
            purchase.purchaseId,
            "refunded",
            normalized.eventCreated
          );
          return { outcome: "refunded", purchaseId: purchase.purchaseId };
        }
        const purchase = await purchaseFromPaymentIntent(
          normalized.paymentIntentId
        );
        if (!purchase) {
          return { outcome: "ignored" };
        }
        const status =
          "state" in normalized && normalized.state === "disputed"
            ? "disputed"
            : "paid";
        await store.transitionLicense(
          purchase.purchaseId,
          status,
          normalized.eventCreated
        );
        return { outcome: status, purchaseId: purchase.purchaseId };
      }
      return { outcome: "ignored" };
    }
  };
}

/** @param {unknown} verified */
function eventObject(verified) {
  if (!verified || typeof verified !== "object") {
    return null;
  }
  const data = Reflect.get(verified, "data");
  const object =
    data && typeof data === "object" ? Reflect.get(data, "object") : null;
  return object && typeof object === "object"
    ? /** @type {Record<string, unknown>} */ (object)
    : null;
}

/** @param {unknown} value */
function objectMetadata(value) {
  const metadata =
    value && typeof value === "object" ? Reflect.get(value, "metadata") : null;
  return metadata && typeof metadata === "object"
    ? /** @type {Record<string, unknown>} */ (metadata)
    : null;
}
