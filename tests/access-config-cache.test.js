import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  forgetRunAccessConfig,
  lastRunAccessConfig,
  rememberRunAccessConfig
} from "../src/game/access-config-cache.js";
import {
  dailyDateIsStale,
  dailyVersionFor,
  getQuestRunRuleset,
  newRunRuleset
} from "../src/game/run-ruleset.js";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-table.js";

const KEY = "echo-maze:access-config:v1";
const config = { rulesetGeneration: 2, dailyVersion: 2, dailyDate: "2026-12-01" };

/** @type {Map<string, string>} */
let store;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (/** @type {string} */ k) => store.get(k) ?? null,
    setItem: (/** @type {string} */ k, /** @type {string} */ v) => store.set(k, v),
    removeItem: (/** @type {string} */ k) => store.delete(k)
  });
});
afterEach(() => {
  forgetRunAccessConfig();
  vi.unstubAllGlobals();
});

describe("access config device storage", () => {
  it("returns the stored config after page memory is lost", () => {
    rememberRunAccessConfig(config);
    store.set(KEY, store.get(KEY) ?? "");
    vi.resetModules();
    return import("../src/game/access-config-cache.js").then((fresh) => {
      expect(fresh.lastRunAccessConfig()).toEqual(config);
    });
  });

  it("gives null on a device with no stored state", () => {
    expect(lastRunAccessConfig()).toBeNull();
  });

  it("gives null for bad JSON and for a storage error", () => {
    store.set(KEY, "{nope");
    expect(lastRunAccessConfig()).toBeNull();
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
      removeItem: () => {
        throw new Error("denied");
      }
    });
    expect(() => rememberRunAccessConfig(config)).not.toThrow();
    expect(lastRunAccessConfig()).toEqual(config);
    forgetRunAccessConfig();
    expect(lastRunAccessConfig()).toBeNull();
  });

  it("does not store a malformed value, and forget clears the device", () => {
    rememberRunAccessConfig({ rulesetGeneration: 9 });
    expect(store.has(KEY)).toBe(false);
    rememberRunAccessConfig(config);
    expect(store.has(KEY)).toBe(true);
    forgetRunAccessConfig();
    expect(store.has(KEY)).toBe(false);
  });

  it("keeps the last valid Offer state after a null or malformed answer", () => {
    rememberRunAccessConfig(config);
    rememberRunAccessConfig(null);
    rememberRunAccessConfig({ rulesetGeneration: 9 });
    expect(lastRunAccessConfig()).toEqual(config);
    expect(JSON.parse(store.get(KEY) ?? "null")).toEqual(config);
  });

  it("selects the successor from the stored Offer state with empty page memory", async () => {
    store.set(KEY, JSON.stringify(config));
    expect(lastRunAccessConfig()).toEqual(config);
    const old = getQuestRunRuleset(1);
    expect(newRunRuleset(1, SUCCESSOR_BY_REVISION).revision).toBe(
      /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[old.revision]
    );
    store.set(KEY, JSON.stringify({ ...config, rulesetGeneration: 1 }));
    expect(newRunRuleset(1, SUCCESSOR_BY_REVISION)).toEqual(old);
  });
});

describe("Daily start guard", () => {
  it("flags a missing or different remembered date as stale", () => {
    expect(dailyDateIsStale("2026-12-01")).toBe(true);
    rememberRunAccessConfig(config);
    expect(dailyDateIsStale("2026-12-01")).toBe(false);
    expect(dailyDateIsStale("2026-12-02")).toBe(true);
  });

  it("gives version 1 for a still-different date and the remembered version for a match", () => {
    rememberRunAccessConfig(config);
    expect(dailyVersionFor("2026-12-02", SUCCESSOR_BY_REVISION)).toBe(1);
    expect(dailyVersionFor("2026-12-01", SUCCESSOR_BY_REVISION)).toBe(2);
  });
});
