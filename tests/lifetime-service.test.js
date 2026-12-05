import {
  LifetimeOwnershipError,
  createLifetimeService
} from "../server/lifetime-service.js";
import { LifetimeVerificationError } from "../server/lifetime-domain.js";
import { describe, expect, it, vi } from "vitest";

const CONFIG = { priceId: "price_echo_test" };
const USER_ID = "user_explorer";
const PURCHASE_ID = "purchase_123";
const SESSION_ID = "cs_test_echo";

function paidCheckout(overrides = {}) {
  return {
    amountTotal: 599,
    currency: "usd",
    livemode: false,
    mode: "payment",
    ownerId: USER_ID,
    paymentIntentId: "pi_echo",
    paymentStatus: "paid",
    priceId: CONFIG.priceId,
    purchaseId: PURCHASE_ID,
    quantity: 1,
    sessionStatus: "complete",
    sessionId: SESSION_ID,
    ...overrides
  };
}

function dependencies(overrides = {}) {
  const store = {
    abandonCheckout: vi.fn().mockResolvedValue(true),
    activatePurchase: vi.fn().mockImplementation(async (_checkout, event) =>
      event
        ? { outcome: "processed" }
        : {
            canStartRun: true,
            lifetime: true,
            state: "lifetime_active"
          }
    ),
    attachCheckout: vi.fn().mockResolvedValue(undefined),
    closeCheckout: vi.fn().mockResolvedValue({ outcome: "processed" }),
    findPurchaseBySession: vi.fn().mockResolvedValue({
      playerId: USER_ID,
      priceId: CONFIG.priceId,
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      status: "open"
    }),
    reservePurchase: vi.fn().mockResolvedValue({
      purchaseId: PURCHASE_ID,
      sessionId: null,
      state: "reserved"
    }),
    transitionEntitlement: vi.fn().mockResolvedValue({
      outcome: "processed"
    })
  };
  const provider = {
    constructWebhookEvent: vi.fn(),
    createCheckout: vi.fn().mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_echo",
      sessionId: SESSION_ID
    }),
    retrieveCheckout: vi.fn().mockResolvedValue(paidCheckout()),
    retrieveCheckoutLink: vi.fn().mockResolvedValue(
      "https://checkout.stripe.com/c/pay/cs_test_echo"
    ),
    retrievePaymentReference: vi.fn().mockResolvedValue({
      ownerId: USER_ID,
      purchaseId: PURCHASE_ID,
      refundedCents: 0,
      state: "paid"
    })
  };
  return {
    config: CONFIG,
    createId: () => PURCHASE_ID,
    mode: /** @type {const} */ ("test"),
    provider,
    recordEvent: vi.fn(),
    store,
    ...overrides
  };
}

describe("Lifetime Membership service", () => {
  it("reserves and attaches one server-owned Checkout", async () => {
    const deps = dependencies();
    const service = createLifetimeService(deps);

    await expect(service.createCheckout(USER_ID)).resolves.toEqual({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_echo",
      purchaseId: PURCHASE_ID,
      state: "checkout_open"
    });
    expect(deps.store.reservePurchase).toHaveBeenCalledWith(
      USER_ID,
      PURCHASE_ID,
      CONFIG.priceId
    );
    expect(deps.provider.createCheckout).toHaveBeenCalledWith({
      purchaseId: PURCHASE_ID,
      userId: USER_ID
    });
    expect(deps.store.attachCheckout).toHaveBeenCalledWith(
      PURCHASE_ID,
      SESSION_ID
    );
  });

  it("reuses an open Checkout and never creates a duplicate", async () => {
    const deps = dependencies();
    deps.store.reservePurchase.mockResolvedValue({
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      state: "open"
    });
    const service = createLifetimeService(deps);

    await service.createCheckout(USER_ID);

    expect(deps.provider.retrieveCheckoutLink).toHaveBeenCalledWith(SESSION_ID);
    expect(deps.provider.createCheckout).not.toHaveBeenCalled();
  });

  it("replaces a closed unpaid Checkout instead of dead-ending retries", async () => {
    const deps = dependencies({
      createId: vi.fn()
        .mockReturnValueOnce(PURCHASE_ID)
        .mockReturnValueOnce("purchase_456")
    });
    deps.store.reservePurchase
      .mockResolvedValueOnce({
        purchaseId: PURCHASE_ID,
        sessionId: SESSION_ID,
        state: "open"
      })
      .mockResolvedValueOnce({
        purchaseId: "purchase_456",
        sessionId: null,
        state: "reserved"
      });
    deps.provider.retrieveCheckoutLink.mockRejectedValue(
      new LifetimeVerificationError("Checkout closed.")
    );
    deps.provider.retrieveCheckout.mockResolvedValue(
      paidCheckout({
        paymentStatus: "unpaid",
        sessionStatus: "expired"
      })
    );
    deps.provider.createCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_new",
      sessionId: "cs_test_new"
    });
    const service = createLifetimeService(deps);

    await expect(service.createCheckout(USER_ID)).resolves.toEqual({
      checkoutUrl: "https://checkout.stripe.com/c/pay/cs_test_new",
      purchaseId: "purchase_456",
      state: "checkout_open"
    });
    expect(deps.store.abandonCheckout).toHaveBeenCalledWith(
      PURCHASE_ID,
      SESSION_ID
    );
    expect(deps.store.attachCheckout).toHaveBeenCalledWith(
      "purchase_456",
      "cs_test_new"
    );
  });

  it("does not replace a completed Checkout while async payment is pending", async () => {
    const deps = dependencies();
    deps.store.reservePurchase.mockResolvedValue({
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      state: "open"
    });
    deps.provider.retrieveCheckoutLink.mockRejectedValue(
      new LifetimeVerificationError("Checkout closed.")
    );
    deps.provider.retrieveCheckout.mockResolvedValue(
      paidCheckout({
        paymentStatus: "unpaid",
        sessionStatus: "complete"
      })
    );
    const service = createLifetimeService(deps);

    await expect(
      service.createCheckout(USER_ID)
    ).rejects.toThrow("Checkout closed.");
    expect(deps.store.abandonCheckout).not.toHaveBeenCalled();
    expect(deps.provider.createCheckout).not.toHaveBeenCalled();
  });

  it("returns active membership without contacting Stripe", async () => {
    const deps = dependencies();
    deps.store.reservePurchase.mockResolvedValue({
      purchaseId: PURCHASE_ID,
      sessionId: null,
      state: "member"
    });
    const service = createLifetimeService(deps);

    await expect(service.createCheckout(USER_ID)).resolves.toEqual({
      checkoutUrl: null,
      purchaseId: PURCHASE_ID,
      state: "lifetime_active"
    });
    expect(deps.provider.createCheckout).not.toHaveBeenCalled();
  });

  it("direct confirmation verifies ownership and activates through the shared operation", async () => {
    const deps = dependencies();
    const service = createLifetimeService(deps);

    await expect(
      service.confirmCheckout(USER_ID, SESSION_ID)
    ).resolves.toMatchObject({
      lifetime: true,
      state: "lifetime_active"
    });
    expect(deps.store.activatePurchase).toHaveBeenCalledWith(
      { ...paidCheckout(), refundedCents: 0 },
      null
    );
    expect(deps.provider.retrievePaymentReference).toHaveBeenCalledWith(
      "pi_echo"
    );
  });

  it("rejects direct confirmation after Stripe reports a full refund", async () => {
    const deps = dependencies();
    deps.provider.retrievePaymentReference.mockResolvedValue({
      ownerId: USER_ID,
      purchaseId: PURCHASE_ID,
      state: "refunded"
    });
    const service = createLifetimeService(deps);

    await expect(
      service.confirmCheckout(USER_ID, SESSION_ID)
    ).rejects.toBeInstanceOf(LifetimeVerificationError);
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
  });

  it("records the store outcome when direct activation cannot link", async () => {
    const deps = dependencies();
    deps.store.activatePurchase.mockResolvedValue({ outcome: "unlinked" });
    const service = createLifetimeService(deps);

    await expect(
      service.confirmCheckout(USER_ID, SESSION_ID)
    ).resolves.toEqual({ outcome: "unlinked" });
    expect(deps.recordEvent).toHaveBeenCalledWith(
      "lifetime_confirmation",
      { outcome: "unlinked" }
    );
  });

  it("rejects a cross-account confirmation before activation", async () => {
    const deps = dependencies();
    deps.store.findPurchaseBySession.mockResolvedValue({
      playerId: "user_someone_else",
      priceId: CONFIG.priceId,
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      status: "open"
    });
    const service = createLifetimeService(deps);

    await expect(
      service.confirmCheckout(USER_ID, SESSION_ID)
    ).rejects.toBeInstanceOf(LifetimeOwnershipError);
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
  });

  it("US-04.1 uses the same activation operation for a signed paid webhook", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_paid",
      type: "checkout.session.completed",
      created: 100,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "processed" });
    expect(deps.store.activatePurchase).toHaveBeenCalledWith(
      { ...paidCheckout(), paymentState: "paid", refundedCents: 0 },
      {
        eventCreated: 100,
        eventId: "evt_paid",
        eventType: "checkout.session.completed"
      }
    );
    expect(deps.store.findPurchaseBySession).toHaveBeenCalledWith(SESSION_ID);
  });

  it("rejects a paid webhook when Session and PaymentIntent owners diverge", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_paid_conflict",
      type: "checkout.session.completed",
      created: 100,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.provider.retrievePaymentReference.mockResolvedValue({
      ownerId: "user_other",
      purchaseId: PURCHASE_ID,
      state: "paid"
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).rejects.toBeInstanceOf(LifetimeVerificationError);
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
  });

  it("returns and records the store outcome for a stale paid webhook", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_paid_stale",
      type: "checkout.session.completed",
      created: 90,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.store.activatePurchase.mockResolvedValue({ outcome: "stale" });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "stale" });
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      eventType: "checkout.session.completed",
      outcome: "stale"
    });
  });

  it("routes refunds and disputes through the entitlement transition", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_dispute",
      type: "charge.dispute.created",
      created: 101,
      livemode: false,
      data: { object: { payment_intent: "pi_echo" } }
    });
    const service = createLifetimeService(deps);

    await service.processWebhook(Buffer.from("{}"), "t=1,v1=signed");

    expect(deps.store.transitionEntitlement).toHaveBeenCalledWith({
      eventCreated: 101,
      eventId: "evt_dispute",
      eventType: "charge.dispute.created",
      ownerId: USER_ID,
      paymentIntentId: "pi_echo",
      purchaseId: PURCHASE_ID,
      refundedCents: 0,
      state: "disputed"
    });
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      eventType: "charge.dispute.created",
      outcome: "processed"
    });
  });

  it("records a bounded outcome when Checkout closes", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_expired",
      type: "checkout.session.expired",
      created: 102,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "processed" });
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      eventType: "checkout.session.expired",
      outcome: "processed"
    });
  });

  it("records an ignored outcome without copying an unknown provider type", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_unknown",
      type: "customer.secret_payload",
      created: 103,
      livemode: false,
      data: { object: { raw: "must-not-leak" } }
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "ignored" });
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      outcome: "ignored"
    });
  });

  it("uses cumulative Stripe state before revoking split refunds", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_partial",
      type: "refund.updated",
      created: 102,
      livemode: false,
      data: {
        object: {
          amount: 300,
          payment_intent: "pi_echo",
          status: "succeeded"
        }
      }
    });
    deps.provider.retrievePaymentReference.mockResolvedValue({
      ownerId: USER_ID,
      purchaseId: PURCHASE_ID,
      refundedCents: 300,
      state: "paid"
    });
    deps.store.transitionEntitlement.mockResolvedValue({
      outcome: "ignored"
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "ignored" });
    // US-02.2: the cumulative refunded cents reach the Financial Fact.
    expect(deps.store.transitionEntitlement).toHaveBeenCalledWith(
      expect.objectContaining({ refundedCents: 300, state: null })
    );

    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_split_complete",
      type: "refund.updated",
      created: 103,
      livemode: false,
      data: {
        object: {
          amount: 299,
          payment_intent: "pi_echo",
          status: "succeeded"
        }
      }
    });
    deps.provider.retrievePaymentReference.mockResolvedValue({
      ownerId: USER_ID,
      purchaseId: PURCHASE_ID,
      state: "refunded"
    });
    deps.store.transitionEntitlement.mockResolvedValue({
      outcome: "processed"
    });

    await service.processWebhook(Buffer.from("{}"), "t=1,v1=signed");
    expect(deps.store.transitionEntitlement).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: "refunded" })
    );
  });

  it.each([
    ["checkout.session.completed", { id: SESSION_ID }],
    ["charge.dispute.created", { payment_intent: "pi_echo" }]
  ])("US-04.2 ignores a live %s event under test mode without a store call", async (type, object) => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_live_in_test",
      type,
      created: 100,
      livemode: true,
      data: { object }
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "ignored", reason: "mode_mismatch" });
    expect(deps.provider.retrieveCheckout).not.toHaveBeenCalled();
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
    expect(deps.store.transitionEntitlement).not.toHaveBeenCalled();
    expect(deps.store.closeCheckout).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      outcome: "ignored"
    });
  });

  it("US-04.4 returns the store duplicate outcome for a repeated event", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_repeat",
      type: "charge.dispute.created",
      created: 101,
      livemode: false,
      data: { object: { payment_intent: "pi_echo" } }
    });
    deps.store.transitionEntitlement.mockResolvedValue({ outcome: "duplicate" });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "duplicate" });
  });

  it("US-04.5 rethrows a store error and records no outcome", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_store_down",
      type: "checkout.session.completed",
      created: 100,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.store.activatePurchase.mockRejectedValue(new Error("store down"));
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).rejects.toThrow("store down");
    expect(deps.recordEvent).not.toHaveBeenCalled();
  });

  it("US-03.1 ignores unpaid async checkout.session.completed without dead-lettering", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_async_pending",
      type: "checkout.session.completed",
      created: 100,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.provider.retrieveCheckout.mockResolvedValue(
      paidCheckout({
        paymentStatus: "unpaid",
        sessionStatus: "complete"
      })
    );
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({
      outcome: "ignored",
      purchaseId: PURCHASE_ID,
      reason: "awaiting_async_payment"
    });
    expect(deps.provider.retrievePaymentReference).not.toHaveBeenCalled();
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      eventType: "checkout.session.completed",
      outcome: "ignored"
    });
  });

  it("US-03.2 activates Lifetime Membership on checkout.session.async_payment_succeeded", async () => {
    const deps = dependencies();
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_async_paid",
      type: "checkout.session.async_payment_succeeded",
      created: 105,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.store.activatePurchase.mockResolvedValue({
      outcome: "processed",
      purchaseId: PURCHASE_ID
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({
      outcome: "processed",
      purchaseId: PURCHASE_ID
    });
    expect(deps.store.activatePurchase).toHaveBeenCalledWith(
      { ...paidCheckout(), paymentState: "paid", refundedCents: 0 },
      {
        eventCreated: 105,
        eventId: "evt_async_paid",
        eventType: "checkout.session.async_payment_succeeded"
      }
    );
  });

  it("US-03.1 verifies an open-session paid webhook against the purchase recorded priceId during rotation", async () => {
    const deps = dependencies({
      config: { priceId: "price_echo_new" }
    });
    deps.store.findPurchaseBySession.mockResolvedValue({
      playerId: USER_ID,
      priceId: "price_echo_old",
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      status: "open"
    });
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_rotated",
      type: "checkout.session.completed",
      created: 110,
      livemode: false,
      data: { object: { id: SESSION_ID } }
    });
    deps.provider.retrieveCheckout.mockResolvedValue(
      paidCheckout({ priceId: "price_echo_old" })
    );
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "processed" });
    expect(deps.store.findPurchaseBySession).toHaveBeenCalledWith(SESSION_ID);
    expect(deps.store.activatePurchase).toHaveBeenCalledWith(
      { ...paidCheckout({ priceId: "price_echo_old" }), paymentState: "paid", refundedCents: 0 },
      {
        eventCreated: 110,
        eventId: "evt_rotated",
        eventType: "checkout.session.completed"
      }
    );
  });

  it("US-03.1 recovers an open paid session against the purchase recorded priceId during rotation", async () => {
    const deps = dependencies({
      config: { priceId: "price_echo_new" }
    });
    deps.store.reservePurchase.mockResolvedValue({
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      state: "open"
    });
    deps.store.findPurchaseBySession.mockResolvedValue({
      playerId: USER_ID,
      priceId: "price_echo_old",
      purchaseId: PURCHASE_ID,
      sessionId: SESSION_ID,
      status: "open"
    });
    deps.provider.retrieveCheckoutLink.mockRejectedValue(
      new LifetimeVerificationError("Checkout already paid.")
    );
    deps.provider.retrieveCheckout.mockResolvedValue(
      paidCheckout({ priceId: "price_echo_old" })
    );
    const service = createLifetimeService(deps);

    await expect(service.createCheckout(USER_ID)).resolves.toEqual({
      checkoutUrl: null,
      purchaseId: PURCHASE_ID,
      state: "lifetime_active"
    });
    expect(deps.store.findPurchaseBySession).toHaveBeenCalledWith(SESSION_ID);
    expect(deps.store.activatePurchase).toHaveBeenCalledWith(
      { ...paidCheckout({ priceId: "price_echo_old" }), refundedCents: 0 },
      null
    );
  });

  it.each([
    ["checkout.session.completed", { id: "cs_test_echo" }],
    ["charge.dispute.created", { payment_intent: "pi_test_echo" }]
  ])("US-03.4 ignores a test %s event under live mode without a store call", async (type, object) => {
    const deps = dependencies({ mode: "live" });
    deps.provider.constructWebhookEvent.mockReturnValue({
      id: "evt_test_in_live",
      type,
      created: 100,
      livemode: false,
      data: { object }
    });
    const service = createLifetimeService(deps);

    await expect(
      service.processWebhook(Buffer.from("{}"), "t=1,v1=signed")
    ).resolves.toEqual({ outcome: "ignored", reason: "mode_mismatch" });
    expect(deps.provider.retrieveCheckout).not.toHaveBeenCalled();
    expect(deps.store.activatePurchase).not.toHaveBeenCalled();
    expect(deps.store.transitionEntitlement).not.toHaveBeenCalled();
    expect(deps.store.closeCheckout).not.toHaveBeenCalled();
    expect(deps.recordEvent).toHaveBeenCalledWith("lifetime_webhook", {
      outcome: "ignored"
    });
  });
});
