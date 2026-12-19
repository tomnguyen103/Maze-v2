import { vi } from "vitest";
import { createClassExpeditionBilling } from "../../server/class-expedition-billing.js";

export const APP_ORIGIN = "https://echo-maze.test";
export const BASE_PRICE = "price_test_expedition_base";
export const EXTENSION_PRICE = "price_test_expedition_extension";

/** @param {Record<string, unknown>} [overrides] */
export function stripeSession(overrides = {}) {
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

export function fakeStore() {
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
export function fakeStripe(sessionOverrides = {}, paymentIntentOverrides = {}) {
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
export function billing(stripe, store, options = {}) {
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
