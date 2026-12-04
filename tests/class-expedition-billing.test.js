import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createClassExpeditionBilling } from "../server/class-expedition-billing.js";

const APP_ORIGIN = "https://echo-maze.test";
const BASE_PRICE = "price_test_expedition_base";
const EXTENSION_PRICE = "price_test_expedition_extension";

/** @param {Record<string, unknown>} [overrides] */
function stripeSession(overrides = {}) {
  const metadata = {
    purchase_kind: "class_expedition_license",
    purchase_id: "9d2f8a34-0000-4000-8000-000000000001",
    expedition_id: "exped_billing_1",
    license_kind: "base",
    sponsor_user_id: "user_sponsor_1"
  };
  return {
    id: "cs_test_expedition_1",
    amount_total: 4900,
    currency: "usd",
    livemode: false,
    mode: "payment",
    metadata,
    payment_intent: { id: "pi_expedition_1", metadata },
    payment_status: "paid",
    status: "open",
    url: "https://checkout.stripe.com/c/pay/cs_test_expedition_1",
    line_items: {
      data: [{ price: { id: BASE_PRICE }, quantity: 1 }]
    },
    ...overrides
  };
}

function fakeStore() {
  return {
    reserveLicense: vi.fn(async () => true),
    activateLicense: vi.fn(async () => true),
    transitionLicense: vi.fn(async () => true)
  };
}

/**
 * @param {Record<string, unknown>} [sessionOverrides]
 * @param {Record<string, unknown>} [paymentIntentOverrides]
 */
function fakeStripe(sessionOverrides = {}, paymentIntentOverrides = {}) {
  const session = stripeSession(sessionOverrides);
  return {
    session,
    checkout: {
      sessions: {
        create: vi.fn(async () => session),
        retrieve: vi.fn(async () => session)
      }
    },
    paymentIntents: {
      retrieve: vi.fn(async () => ({
        id: "pi_expedition_1",
        livemode: false,
        amount_received: session.amount_total,
        latest_charge: {
          refunded: true,
          amount_refunded: session.amount_total
        },
        metadata: session.metadata,
        ...paymentIntentOverrides
      }))
    }
  };
}

/**
 * @param {ReturnType<typeof fakeStripe>} stripe
 * @param {ReturnType<typeof fakeStore>} store
 * @param {{ onReleaseFailure?: (details: { name: string }) => void }} [options]
 */
function billing(stripe, store, options = {}) {
  return createClassExpeditionBilling({
    appOrigin: APP_ORIGIN,
    basePriceId: BASE_PRICE,
    extensionPriceId: EXTENSION_PRICE,
    getStripe: async () => stripe,
    store,
    createId: () => "9d2f8a34-0000-4000-8000-000000000001",
    ...options
  });
}

describe("Class Expedition billing", () => {
  it("creates a test-mode License checkout with idempotent purchase identity", async () => {
    const stripe = fakeStripe();
    const store = fakeStore();
    const result = await billing(stripe, store).createLicenseCheckout({
      userId: "user_sponsor_1",
      classroomId: "org_class_1",
      expeditionId: "exped_billing_1",
      kind: "base"
    });

    expect(store.reserveLicense).toHaveBeenCalledWith("user_sponsor_1", {
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001",
      expeditionId: "exped_billing_1",
      classroomId: "org_class_1",
      kind: "base",
      priceId: BASE_PRICE
    });
    const [payload, options] = /** @type {any[]} */ (
      stripe.checkout.sessions.create.mock.calls[0]
    );
    expect(payload.mode).toBe("payment");
    expect(payload.allow_promotion_codes).toBe(false);
    expect(payload.line_items).toEqual([{ price: BASE_PRICE, quantity: 1 }]);
    expect(payload.metadata).toMatchObject({
      purchase_kind: "class_expedition_license",
      purchase_id: "9d2f8a34-0000-4000-8000-000000000001",
      expedition_id: "exped_billing_1",
      license_kind: "base",
      sponsor_user_id: "user_sponsor_1"
    });
    expect(payload.payment_intent_data.metadata).toEqual(payload.metadata);
    expect(payload.success_url.startsWith(`${APP_ORIGIN}/class`)).toBe(true);
    expect(payload.cancel_url.startsWith(`${APP_ORIGIN}/class`)).toBe(true);
    expect(options.idempotencyKey).toBe(
      "echo-maze-expedition:9d2f8a34-0000-4000-8000-000000000001"
    );
    expect(result).toEqual({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_expedition_1",
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001"
    });
  });

  it("uses the extension price for a five-seat extension", async () => {
    const stripe = fakeStripe({
      metadata: {
        purchase_kind: "class_expedition_license",
        purchase_id: "9d2f8a34-0000-4000-8000-000000000001",
        expedition_id: "exped_billing_1",
        license_kind: "extension",
        sponsor_user_id: "user_sponsor_1"
      },
      line_items: { data: [{ price: { id: EXTENSION_PRICE }, quantity: 1 }] }
    });
    const store = fakeStore();
    await billing(stripe, store).createLicenseCheckout({
      userId: "user_sponsor_1",
      classroomId: "org_class_1",
      expeditionId: "exped_billing_1",
      kind: "extension"
    });
    const [payload] = /** @type {any[]} */ (
      stripe.checkout.sessions.create.mock.calls[0]
    );
    expect(payload.line_items).toEqual([
      { price: EXTENSION_PRICE, quantity: 1 }
    ]);
  });

  it("US-12.2 refuses a live-mode, closed, or off-host created checkout", async () => {
    for (const overrides of [
      { livemode: true },
      { status: "complete" },
      { url: "https://evil.example/checkout" },
      { amount_total: 0 }
    ]) {
      const stripe = fakeStripe(overrides);
      const store = fakeStore();
      await expect(
        billing(stripe, store).createLicenseCheckout({
          userId: "user_sponsor_1",
          classroomId: "org_class_1",
          expeditionId: "exped_billing_1",
          kind: "base"
        })
      ).rejects.toThrow();
    }
  });

  it("US-04.1 / US-04.5 releases a failed checkout reservation and logs only a safe error name when release fails", async () => {
    const stripe = fakeStripe();
    stripe.checkout.sessions.create.mockRejectedValueOnce(
      new Error("Stripe checkout creation failed")
    );
    const store = fakeStore();
    store.transitionLicense.mockRejectedValueOnce(
      new Error("connection dropped sk_test_secret_must_not_leak")
    );
    const onReleaseFailure = vi.fn(() => {
      throw new Error("logger unavailable");
    });

    await expect(
      billing(stripe, store, { onReleaseFailure }).createLicenseCheckout({
        userId: "user_sponsor_1",
        classroomId: "org_class_1",
        expeditionId: "exped_billing_1",
        kind: "base"
      })
    ).rejects.toThrow("Stripe checkout creation failed");

    expect(store.transitionLicense).toHaveBeenCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "failed",
      0
    );
    expect(onReleaseFailure).toHaveBeenCalledWith({ name: "Error" });
  });

  it("US-04.1 / US-04.3 / US-04.6 ships forward migration 0039 allowing pending failed release at timestamp 0", () => {
    const sql = readFileSync(
      new URL(
        "../db/migrations/0039_class_expedition_license_transitions.sql",
        import.meta.url
      ),
      "utf8"
    );
    expect(sql).toContain(
      "CREATE OR REPLACE FUNCTION transition_class_expedition_license("
    );
    expect(sql).toContain("SECURITY DEFINER");
    expect(sql).toContain("SET search_path = pg_catalog, public");
    expect(sql).toContain("p_event_created = 0 AND p_status <> 'failed'");
    expect(sql).toContain("status = 'pending'");
    expect(sql).toContain("state_event_created = 0");
    expect(sql).toContain(
      "GRANT EXECUTE ON FUNCTION transition_class_expedition_license("
    );
  });

  it("owns only events that carry the Expedition purchase kind", async () => {
    const stripe = fakeStripe();
    const store = fakeStore();
    const owner = billing(stripe, store);

    await expect(
      owner.ownsEvent({
        id: "evt_1",
        type: "checkout.session.completed",
        created: 100,
        data: { object: stripeSession() }
      })
    ).resolves.toBe(true);
    await expect(
      owner.ownsEvent({
        id: "evt_2",
        type: "checkout.session.completed",
        created: 100,
        data: {
          object: stripeSession({
            metadata: { purchase_id: "lifetime-purchase" }
          })
        }
      })
    ).resolves.toBe(false);
    await expect(
      owner.ownsEvent({
        id: "evt_3",
        type: "refund.created",
        created: 100,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).resolves.toBe(true);
    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith(
      "pi_expedition_1",
      { expand: ["latest_charge"] }
    );
  });

  it("US-04.2 leaves a live-mode refund event to the Lifetime service without a Stripe lookup", async () => {
    const stripe = fakeStripe();
    const owner = billing(stripe, fakeStore());
    await expect(
      owner.ownsEvent({
        id: "evt_live_1",
        type: "refund.created",
        livemode: true,
        created: 100,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).resolves.toBe(false);
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
  });

  it("activates the License from a paid test-mode checkout event", async () => {
    const stripe = fakeStripe({ status: "complete" });
    const store = fakeStore();
    const result = await billing(stripe, store).processVerifiedEvent({
      id: "evt_paid_1",
      type: "checkout.session.completed",
      created: 1234,
      data: { object: stripeSession() }
    });
    expect(store.activateLicense).toHaveBeenCalledWith({
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001",
      checkoutSessionId: "cs_test_expedition_1",
      paymentIntentId: "pi_expedition_1",
      amount: 4900,
      currency: "usd",
      eventCreated: 1234
    });
    expect(result).toMatchObject({ outcome: "activated" });
  });

  it("US-12.2 never activates from a live-mode or unpaid session", async () => {
    for (const overrides of [
      { livemode: true },
      { payment_status: "unpaid" },
      { amount_total: 0 },
      { currency: "eur" }
    ]) {
      const stripe = fakeStripe(overrides);
      const store = fakeStore();
      await expect(
        billing(stripe, store).processVerifiedEvent({
          id: "evt_bad_1",
          type: "checkout.session.completed",
          created: 1234,
          data: { object: stripeSession(overrides) }
        })
      ).rejects.toThrow();
      expect(store.activateLicense).not.toHaveBeenCalled();
    }
  });

  it("records expiry, refund, and dispute transitions idempotently", async () => {
    const stripe = fakeStripe();
    const store = fakeStore();
    const owner = billing(stripe, store);

    await owner.processVerifiedEvent({
      id: "evt_exp_1",
      type: "checkout.session.expired",
      created: 2000,
      data: { object: stripeSession() }
    });
    expect(store.transitionLicense).toHaveBeenLastCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "expired",
      2000
    );

    await owner.processVerifiedEvent({
      id: "evt_ref_1",
      type: "refund.created",
      created: 3000,
      data: {
        object: { payment_intent: "pi_expedition_1", status: "succeeded" }
      }
    });
    expect(store.transitionLicense).toHaveBeenLastCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "refunded",
      3000
    );

    await owner.processVerifiedEvent({
      id: "evt_disp_1",
      type: "charge.dispute.created",
      created: 4000,
      data: { object: { payment_intent: "pi_expedition_1" } }
    });
    expect(store.transitionLicense).toHaveBeenLastCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "disputed",
      4000
    );

    await owner.processVerifiedEvent({
      id: "evt_disp_2",
      type: "charge.dispute.closed",
      created: 5000,
      data: { object: { payment_intent: "pi_expedition_1", status: "won" } }
    });
    expect(store.transitionLicense).toHaveBeenLastCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "paid",
      5000
    );
  });

  it("ignores unrelated or malformed events without store writes", async () => {
    const stripe = fakeStripe();
    const store = fakeStore();
    const result = await billing(stripe, store).processVerifiedEvent({
      id: "evt_noise_1",
      type: "payment_intent.created",
      created: 6000,
      data: { object: { id: "pi_expedition_1" } }
    });
    expect(result).toEqual({ outcome: "ignored" });
    expect(store.activateLicense).not.toHaveBeenCalled();
    expect(store.transitionLicense).not.toHaveBeenCalled();
  });

  it("US-05.1 ignores a partial refund without revoking the License and expands latest_charge", async () => {
    const stripe = fakeStripe(
      {},
      {
        amount_received: 4900,
        latest_charge: { refunded: false, amount_refunded: 1500 }
      }
    );
    const store = fakeStore();
    const service = billing(stripe, store);
    const refundEvent = {
      id: "evt_partial_ref_1",
      type: "refund.created",
      created: 3100,
      data: {
        object: { payment_intent: "pi_expedition_1", status: "succeeded" }
      }
    };
    expect(await service.ownsEvent(refundEvent)).toBe(true);
    const result = await service.processVerifiedEvent(refundEvent);

    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledTimes(1);
    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith(
      "pi_expedition_1",
      { expand: ["latest_charge"] }
    );
    expect(result).toEqual({
      outcome: "ignored",
      reason: "partial_refund",
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001"
    });
    expect(store.transitionLicense).not.toHaveBeenCalled();
  });

  it("US-05.2 enforces exact full-refund boundaries (amount_received - 1 vs exact equality)", async () => {
    const oneCentUnderStripe = fakeStripe(
      {},
      {
        amount_received: 4900,
        latest_charge: { refunded: false, amount_refunded: 4899 }
      }
    );
    const oneCentUnderStore = fakeStore();
    await expect(
      billing(oneCentUnderStripe, oneCentUnderStore).processVerifiedEvent({
        id: "evt_ref_under",
        type: "refund.updated",
        created: 3200,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).resolves.toEqual({
      outcome: "ignored",
      reason: "partial_refund",
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001"
    });
    expect(oneCentUnderStore.transitionLicense).not.toHaveBeenCalled();

    const exactFullStripe = fakeStripe(
      {},
      {
        amount_received: 4900,
        latest_charge: { refunded: false, amount_refunded: 4900 }
      }
    );
    const exactFullStore = fakeStore();
    await expect(
      billing(exactFullStripe, exactFullStore).processVerifiedEvent({
        id: "evt_ref_exact",
        type: "refund.updated",
        created: 3201,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).resolves.toEqual({
      outcome: "refunded",
      purchaseId: "9d2f8a34-0000-4000-8000-000000000001"
    });
    expect(exactFullStore.transitionLicense).toHaveBeenCalledWith(
      "9d2f8a34-0000-4000-8000-000000000001",
      "refunded",
      3201
    );
  });

  it("US-05.5 propagates Stripe retrieval failure or unexpanded latest_charge so webhook retries", async () => {
    const failingStripe = fakeStripe();
    failingStripe.paymentIntents.retrieve.mockRejectedValueOnce(
      new Error("Stripe unavailable")
    );
    const failingStore = fakeStore();
    await expect(
      billing(failingStripe, failingStore).processVerifiedEvent({
        id: "evt_ref_fail",
        type: "refund.created",
        created: 3300,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).rejects.toThrow("Stripe unavailable");
    expect(failingStore.transitionLicense).not.toHaveBeenCalled();

    const unexpandedStripe = fakeStripe({}, { latest_charge: "ch_unexpanded" });
    const unexpandedStore = fakeStore();
    await expect(
      billing(unexpandedStripe, unexpandedStore).processVerifiedEvent({
        id: "evt_ref_unexpanded",
        type: "refund.created",
        created: 3301,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).rejects.toThrow();
    expect(unexpandedStore.transitionLicense).not.toHaveBeenCalled();
  });

  it("US-05.6 rejects live-mode refund events without store writes", async () => {
    const stripe = fakeStripe({}, { livemode: true });
    const store = fakeStore();
    await expect(
      billing(stripe, store).processVerifiedEvent({
        id: "evt_ref_live",
        type: "refund.created",
        livemode: true,
        created: 3400,
        data: {
          object: { payment_intent: "pi_expedition_1", status: "succeeded" }
        }
      })
    ).rejects.toThrow();
    expect(store.transitionLicense).not.toHaveBeenCalled();
  });

  it("US-05.3 / US-05.4 encodes same-second status precedence, late full refunds, and failed-slot activation recovery in migration 0039", () => {
    const sql = readFileSync(
      new URL(
        "../db/migrations/0039_class_expedition_license_transitions.sql",
        import.meta.url
      ),
      "utf8"
    );
    expect(sql).toContain("CREATE OR REPLACE FUNCTION activate_class_expedition_license");
    expect(sql).toContain("status = 'failed' AND state_event_created = 0");
    expect(sql).toContain("GREATEST(state_event_created, p_event_created)");
    expect(sql).toContain("p_status = 'refunded'");
    expect(sql).toContain("state_event_created = p_event_created");
    expect(sql).toContain("status <> 'refunded'");
    expect(sql).toContain("(p_status <> 'paid' OR status IN ('paid', 'disputed'))");
  });
});
