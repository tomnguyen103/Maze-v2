import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeLifetimeConfig,
  LifetimeConfigurationError,
  loadLifetimeConfig,
  resolveBillingConfiguration,
  resolveCheckoutGate,
  resolveEnforcement,
  resolveEnforcementEnabled
} from "../server/lifetime-config.js";
import { createPlayerApi } from "../server/player-api.js";

const testEnv = {
  ECHO_MAZE_APP_ORIGIN: "https://maze.example",
  STRIPE_PRICE_ID: "price_echo_test",
  STRIPE_SECRET_KEY: "sk_test_safe-placeholder",
  STRIPE_WEBHOOK_SECRET: "whsec_safe-placeholder"
};

const liveEnv = {
  ...testEnv,
  ECHO_MAZE_BILLING_MODE: "live",
  STRIPE_SECRET_KEY: "sk_live_safe-placeholder",
  VERCEL_ENV: "production"
};

/** @param {Record<string, string | undefined>} env @param {string} key */
function without(env, key) {
  return Object.fromEntries(Object.entries(env).filter(([name]) => name !== key));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("US-01 Billing Mode configuration", () => {
  it("US-01.1 an unset mode loads test mode with no mode field", () => {
    const result = describeLifetimeConfig(testEnv);
    expect(result.mode).toBe("test");
    expect(result.refusal).toBeNull();
    expect(result.config).not.toBeNull();
    expect(result.config).not.toHaveProperty("mode");
  });

  it("US-01.2 live loads with a live key on production over https", () => {
    const result = describeLifetimeConfig(liveEnv);
    expect(result.mode).toBe("live");
    expect(result.refusal).toBeNull();
    expect(result.config).toEqual({
      appOrigin: "https://maze.example",
      priceId: "price_echo_test",
      secretKey: "sk_live_safe-placeholder",
      webhookSecret: "whsec_safe-placeholder",
      expedition: null
    });
  });

  it.each(["sandbox", "LIVE"])(
    "US-01.2 refuses the mode value %s with a named reason",
    (value) => {
      const result = describeLifetimeConfig({
        ...testEnv,
        ECHO_MAZE_BILLING_MODE: value
      });
      expect(result).toEqual({
        mode: null,
        config: null,
        refusal: "invalid_mode"
      });
    }
  );

  it.each([
    ["test mode with a live key", { ...testEnv, STRIPE_SECRET_KEY: "sk_live_x" }],
    [
      "live mode with a test key",
      { ...liveEnv, STRIPE_SECRET_KEY: "sk_test_safe-placeholder" }
    ]
  ])("US-01.3 refuses %s with key_mode_mismatch", (_label, env) => {
    const result = describeLifetimeConfig(env);
    expect(result.config).toBeNull();
    expect(result.refusal).toBe("key_mode_mismatch");
  });

  it("US-01.4 the same environment loads twice to equal configs of one mode", () => {
    const first = describeLifetimeConfig(liveEnv);
    const second = describeLifetimeConfig(liveEnv);
    expect(second).toEqual(first);
    expect(second.mode).toBe(first.mode);
  });

  it.each(["STRIPE_PRICE_ID", "STRIPE_WEBHOOK_SECRET", "ECHO_MAZE_APP_ORIGIN"])(
    "US-01.5 returns no config when %s is missing",
    (key) => {
      expect(loadLifetimeConfig(without(testEnv, key))).toBeNull();
      expect(loadLifetimeConfig(without(liveEnv, key))).toBeNull();
    }
  );
});

describe("US-02 live mode only in production", () => {
  it("US-02.1 live loads on production over https with NODE_ENV alone", () => {
    const env = { ...without(liveEnv, "VERCEL_ENV"), NODE_ENV: "production" };
    expect(describeLifetimeConfig(env).mode).toBe("live");
    expect(describeLifetimeConfig(liveEnv).mode).toBe("live");
  });

  it.each([
    ["a Vercel preview", { ...liveEnv, VERCEL_ENV: "preview" }],
    [
      "a non-production NODE_ENV",
      { ...without(liveEnv, "VERCEL_ENV"), NODE_ENV: "development" }
    ]
  ])("US-02.2 refuses live on %s with live_requires_production", (_label, env) => {
    const result = describeLifetimeConfig(env);
    expect(result.config).toBeNull();
    expect(result.refusal).toBe("live_requires_production");
  });

  it("US-02.2 keeps test loading on a Vercel preview", () => {
    const result = describeLifetimeConfig({ ...testEnv, VERCEL_ENV: "preview" });
    expect(result.mode).toBe("test");
    expect(result.config).not.toBeNull();
  });

  it("US-02.2 refuses live on an http origin with live_requires_https_origin", () => {
    const result = describeLifetimeConfig({
      ...liveEnv,
      ECHO_MAZE_APP_ORIGIN: "http://maze.example"
    });
    expect(result.config).toBeNull();
    expect(result.refusal).toBe("live_requires_https_origin");
  });

  it.each([
    "https://localhost:3000",
    "https://127.0.0.1:8443",
    "https://[::1]:8443",
    "http://localhost:3000",
    "https://app.localhost",
    "https://localhost./"
  ])("US-02.3 refuses live on the localhost origin %s", (origin) => {
    const result = describeLifetimeConfig({
      ...liveEnv,
      ECHO_MAZE_APP_ORIGIN: origin
    });
    expect(result.config).toBeNull();
    expect(result.refusal).toBe("live_requires_https_origin");
  });

  it("US-12.1 live mode loads no Class Expedition prices", () => {
    const expeditionPrices = {
      STRIPE_EXPEDITION_PRICE_ID: "price_expedition_base",
      STRIPE_EXPEDITION_EXTENSION_PRICE_ID: "price_expedition_extension"
    };
    expect(
      loadLifetimeConfig({ ...testEnv, ...expeditionPrices })?.expedition
    ).not.toBeNull();
    expect(
      loadLifetimeConfig({ ...liveEnv, ...expeditionPrices })?.expedition
    ).toBeNull();
  });

  it("US-02.4 a refused live config makes the boot throw with the reason", () => {
    expect(() =>
      resolveBillingConfiguration({ ...liveEnv, VERCEL_ENV: "preview" })
    ).toThrow(LifetimeConfigurationError);
    expect(() =>
      resolveBillingConfiguration({ ...liveEnv, VERCEL_ENV: "preview" })
    ).toThrow("live_requires_production");
  });

  it("US-02.4 the long-running server boots through the billing check", () => {
    const boot = readFileSync(
      fileURLToPath(new URL("../server.js", import.meta.url)),
      "utf8"
    );
    expect(boot).toContain("resolveBillingConfiguration(process.env)");
  });

  it("US-02.4 the serverless path logs a billing refusal once per instance", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    createPlayerApi({ ...liveEnv, VERCEL_ENV: "preview" });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ reason: "live_requires_production" })
    );
  });
});

describe("Pilot checkout gate", () => {
  it("US-01.1 opens live checkout to a Pilot Account while Public Checkout is closed", () => {
    const open = resolveCheckoutGate({
      ...liveEnv,
      LIFETIME_PILOT_ACCOUNT_IDS: "user_owner"
    });

    expect(open("user_owner")).toBe(true);
    expect(open("user_stranger")).toBe(false);
  });

  it("US-01.2 opens checkout to every caller in test mode or with Public Checkout open", () => {
    expect(resolveCheckoutGate(testEnv)("user_any")).toBe(true);
    expect(
      resolveCheckoutGate({ ...liveEnv, LIFETIME_PUBLIC_CHECKOUT_ENABLED: "true" })(
        "user_any"
      )
    ).toBe(true);
  });

  it("US-01.2 matches trimmed ids exactly and lets no empty entry match", () => {
    const open = resolveCheckoutGate({
      ...liveEnv,
      LIFETIME_PILOT_ACCOUNT_IDS: " user_a , ,user_b,\nuser_c user_d"
    });

    for (const id of ["user_a", "user_b", "user_c", "user_d"]) {
      expect(open(id)).toBe(true);
    }
    expect(open("")).toBe(false);
    expect(open("user_")).toBe(false);
    expect(open("user_a ")).toBe(false);
  });

  it.each(["TRUE", "1", "yes", " true", ""])(
    "US-01.3 keeps Public Checkout closed for the value %j",
    (value) => {
      const open = resolveCheckoutGate({
        ...liveEnv,
        LIFETIME_PUBLIC_CHECKOUT_ENABLED: value
      });

      expect(open("user_any")).toBe(false);
    }
  );

  it("US-01.3 closes checkout to every caller with no pilot list or an unknown mode", () => {
    expect(resolveCheckoutGate(liveEnv)("user_any")).toBe(false);
    expect(
      resolveCheckoutGate({ ...testEnv, ECHO_MAZE_BILLING_MODE: "Live" })("user_any")
    ).toBe(false);
  });
});

describe("Enforcement with Public Checkout", () => {
  const enforcedLive = { ...liveEnv, RUN_ACCESS_ENFORCEMENT_ENABLED: "true" };

  it("US-02.1 enables live enforcement once Public Checkout is open", () => {
    expect(
      resolveEnforcement({ ...enforcedLive, LIFETIME_PUBLIC_CHECKOUT_ENABLED: "true" })
    ).toEqual({ enabled: true, refusal: null });
  });

  it("US-02.2 ignores the Public Checkout switch in test mode", () => {
    expect(
      resolveEnforcement({ ...testEnv, RUN_ACCESS_ENFORCEMENT_ENABLED: "true" })
    ).toEqual({ enabled: true, refusal: null });
  });

  it("US-02.3 refuses live enforcement while Public Checkout is closed, with Pilot Accounts too", () => {
    const decision = resolveEnforcement({
      ...enforcedLive,
      LIFETIME_PILOT_ACCOUNT_IDS: "user_owner"
    });

    expect(decision.enabled).toBe(false);
    expect(decision.refusal).toContain("LIFETIME_PUBLIC_CHECKOUT_ENABLED");
    expect(decision.refusal).toMatch(/Reason: checkout_closed\.$/);
  });

  it("US-02.4 returns the same decision for the same environment", () => {
    expect(resolveEnforcement(enforcedLive)).toEqual(resolveEnforcement(enforcedLive));
  });

  it("US-02.5 makes the long-running boot throw the checkout_closed refusal", () => {
    expect(() => resolveEnforcementEnabled(enforcedLive)).toThrow(
      LifetimeConfigurationError
    );
    expect(() => resolveEnforcementEnabled(enforcedLive)).toThrow("checkout_closed");
  });

  it("US-07.3 wires the gate into the checkout route", () => {
    const api = readFileSync(
      fileURLToPath(new URL("../server/player-api.js", import.meta.url)),
      "utf8"
    );

    expect(api).toContain("checkoutOpen: resolveCheckoutGate(env)");
  });

  it("US-03.3 trims whitespace around ECHO_MAZE_BILLING_MODE in config and checkout gate", () => {
    const paddedLive = {
      ...liveEnv,
      ECHO_MAZE_BILLING_MODE: " live \n",
      LIFETIME_PILOT_ACCOUNT_IDS: "user_owner"
    };
    const described = describeLifetimeConfig(paddedLive);
    expect(described.mode).toBe("live");
    expect(described.refusal).toBeNull();
    expect(described.config).not.toBeNull();

    const gate = resolveCheckoutGate(paddedLive);
    expect(gate("user_owner")).toBe(true);
    expect(gate("user_stranger")).toBe(false);

    const paddedTest = describeLifetimeConfig({
      ...testEnv,
      ECHO_MAZE_BILLING_MODE: "  test  "
    });
    expect(paddedTest.mode).toBe("test");
    expect(paddedTest.config).not.toBeNull();
  });
});
