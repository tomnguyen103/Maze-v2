import { vi } from "vitest";

export const CONFIG = { priceId: "price_echo_test" };
export const USER_ID = "user_explorer";
export const PURCHASE_ID = "purchase_123";
export const SESSION_ID = "cs_test_echo";

export function paidCheckout(overrides = {}) {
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

export function dependencies(overrides = {}) {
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
