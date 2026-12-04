import { describe, expect, it, vi } from "vitest";
import {
  createLazyStripe,
  STRIPE_CLIENT_OPTIONS
} from "../server/stripe-client.js";

describe("STRIPE_CLIENT_OPTIONS", () => {
  it("US-02.1 pins the installed Stripe API version and bounds timeout and retries", () => {
    expect(Object.isFrozen(STRIPE_CLIENT_OPTIONS)).toBe(true);
    expect(STRIPE_CLIENT_OPTIONS).toEqual({
      apiVersion: "2026-06-24.dahlia",
      timeout: 10_000,
      maxNetworkRetries: 1
    });
  });
});

describe("createLazyStripe", () => {
  it("US-02.1 builds the Stripe client lazily with STRIPE_CLIENT_OPTIONS and caches it", async () => {
    /** @type {FakeStripe[]} */
    const instances = [];
    class FakeStripe {
      /** @param {string} key @param {unknown} options */
      constructor(key, options) {
        this.key = key;
        this.options = options;
        instances.push(this);
      }
    }
    const loadStripe = vi.fn(async () => ({ default: FakeStripe }));
    const getStripe = createLazyStripe("sk_test_example", {
      loadStripe: /** @type {any} */ (loadStripe)
    });

    expect(loadStripe).not.toHaveBeenCalled();

    const first = getStripe();
    const second = getStripe();
    expect(first).toBe(second);
    expect(loadStripe).toHaveBeenCalledTimes(1);

    const client = await first;
    expect(client).toBe(instances[0]);
    expect(instances[0]).toMatchObject({
      key: "sk_test_example",
      options: STRIPE_CLIENT_OPTIONS
    });
  });

  it("US-02.1 clears the cached wrapper promise when the import rejects so a retry succeeds", async () => {
    class FakeStripe {
      /** @param {string} key @param {unknown} options */
      constructor(key, options) {
        this.key = key;
        this.options = options;
      }
    }
    const loadStripe = vi
      .fn()
      .mockRejectedValueOnce(new Error("transient module load failure"))
      .mockResolvedValueOnce({ default: FakeStripe });

    const getStripe = createLazyStripe("sk_test_retry", {
      loadStripe: /** @type {any} */ (loadStripe)
    });

    const firstA = getStripe();
    const firstB = getStripe();
    expect(firstA).toBe(firstB);

    await expect(firstA).rejects.toThrow("transient module load failure");
    await expect(firstB).rejects.toThrow("transient module load failure");

    const retry = await getStripe();
    expect(retry).toBeInstanceOf(FakeStripe);
    expect(loadStripe).toHaveBeenCalledTimes(2);
  });

  it("US-02.1 clears the cached wrapper promise when Stripe construction throws", async () => {
    class FlakyStripe {
      static calls = 0;
      constructor() {
        FlakyStripe.calls += 1;
        if (FlakyStripe.calls === 1) {
          throw new Error("constructor failed");
        }
      }
    }
    const loadStripe = vi.fn(async () => ({ default: FlakyStripe }));
    const getStripe = createLazyStripe("sk_test_ctor", {
      loadStripe: /** @type {any} */ (loadStripe)
    });

    await expect(getStripe()).rejects.toThrow("constructor failed");
    const recovered = await getStripe();
    expect(recovered).toBeInstanceOf(FlakyStripe);
    expect(loadStripe).toHaveBeenCalledTimes(2);
  });
});
