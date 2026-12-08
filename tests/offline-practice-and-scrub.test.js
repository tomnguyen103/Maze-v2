import { describe, expect, it } from "vitest";
import {
  ownerMismatch,
  hasUnverifiedOfflineResult,
  OFFLINE_ACCOUNT_SCOPED_KEYS,
  OFFLINE_ACTION_LOG_KEY,
  OFFLINE_RECEIPT_KEY,
  OFFLINE_RUN_RECORD_KEY,
  scrubOfflineState
} from "../src/game/offline-local-scrub.js";
import { ACTIVE_RUN_RECOVERY_KEY } from "../src/game/local-recovery-scrub.js";

/** @param {Record<string, string>} [seed] */
function fakeStorage(seed = {}) {
  const entries = new Map(Object.entries(seed));
  return {
    keys: () => [...entries.keys()],
    getItem: (/** @type {string} */ key) => entries.get(key) ?? null,
    setItem: (/** @type {string} */ key, /** @type {string} */ value) =>
      entries.set(key, value),
    removeItem: (/** @type {string} */ key) => entries.delete(key)
  };
}

describe("Offline sign-out cleanup", () => {
  function populated() {
    return fakeStorage({
      ...Object.fromEntries(
        OFFLINE_ACCOUNT_SCOPED_KEYS.map((key) => [key, "{}"])
      ),
      [ACTIVE_RUN_RECOVERY_KEY]: "{}",
      "echo-maze:public-shell": "kept",
      "echo-maze:first-light:v1": "seen"
    });
  }

  it("erases every account-scoped artefact, asserted per key", () => {
    const storage = populated();

    expect(scrubOfflineState(storage)).toBe(true);

    for (const key of OFFLINE_ACCOUNT_SCOPED_KEYS) {
      expect(storage.getItem(key)).toBeNull();
    }
    expect(storage.getItem(ACTIVE_RUN_RECOVERY_KEY)).toBeNull();
  });

  it("leaves public, non-account state alone", () => {
    const storage = populated();

    scrubOfflineState(storage);

    expect(storage.getItem("echo-maze:public-shell")).toBe("kept");
    expect(storage.getItem("echo-maze:first-light:v1")).toBe("seen");
  });

  it("leaves another account nothing to reuse or inspect", () => {
    const storage = fakeStorage({
      ...Object.fromEntries(
        OFFLINE_ACCOUNT_SCOPED_KEYS.map((key) => [key, "{}"])
      ),
      "echo-maze:offline-practice-trail:counting-to-twenty":
        JSON.stringify({ questionIds: ["bright-foundation-1"] }),
      [ACTIVE_RUN_RECOVERY_KEY]: "{}",
      "echo-maze:public-shell": "kept",
      "echo-maze:first-light:v1": "seen"
    });

    scrubOfflineState(storage);

    expect(storage.keys().sort()).toEqual([
      "echo-maze:first-light:v1",
      "echo-maze:public-shell"
    ]);
  });

  it("warns before sign-out when an unverified result would be lost", () => {
    expect(
      hasUnverifiedOfflineResult(
        fakeStorage({
          [OFFLINE_RUN_RECORD_KEY]: JSON.stringify({
            verification: "pending"
          })
        })
      )
    ).toBe(true);
    expect(
      hasUnverifiedOfflineResult(
        fakeStorage({ [OFFLINE_ACTION_LOG_KEY]: "{}" })
      )
    ).toBe(true);
    expect(
      hasUnverifiedOfflineResult(
        fakeStorage({
          [OFFLINE_RUN_RECORD_KEY]: JSON.stringify({
            verification: "verified"
          })
        })
      )
    ).toBe(false);
    expect(hasUnverifiedOfflineResult(fakeStorage())).toBe(false);
  });

  it("treats unreadable local state as unverified rather than silently fine", () => {
    expect(
      hasUnverifiedOfflineResult(
        fakeStorage({ [OFFLINE_RUN_RECORD_KEY]: "not json" })
      )
    ).toBe(true);
  });

  it("detects a receipt left by a different identity before startup reuse", () => {
    const receipt = JSON.stringify({ binding: { playerId: "user_previous" } });
    expect(
      ownerMismatch(
        "user_current",
        fakeStorage({ [OFFLINE_RECEIPT_KEY]: receipt })
      )
    ).toBe(true);
    expect(
      ownerMismatch(
        "user_previous",
        fakeStorage({ [OFFLINE_RECEIPT_KEY]: receipt })
      )
    ).toBe(false);
    expect(
      ownerMismatch(
        null,
        fakeStorage({ [OFFLINE_RECEIPT_KEY]: receipt })
      )
    ).toBe(true);
    expect(
      ownerMismatch(
        null,
        fakeStorage({
          [OFFLINE_RECEIPT_KEY]: JSON.stringify({ binding: { playerId: null } })
        })
      )
    ).toBe(false);
  });

  it("uses the owner marker on an outcome-only record after reconciliation", () => {
    const record = JSON.stringify({
      schema: "echo-maze-offline-run-record/1",
      playerId: "user_previous",
      verification: "verified"
    });
    const storage = fakeStorage({ [OFFLINE_RUN_RECORD_KEY]: record });

    expect(ownerMismatch("user_current", storage)).toBe(true);
    expect(ownerMismatch("user_previous", storage)).toBe(false);
    expect(ownerMismatch(null, storage)).toBe(true);
  });

  it("runs even when the offline chunk never loaded", async () => {
    // The module is reachable on its own, importing nothing from the offline
    // play chunk, which is the whole point of the Milestone 4 precedent.
    const source = await import("../src/game/offline-local-scrub.js");

    expect(typeof source.scrubOfflineState).toBe("function");
    expect(scrubOfflineState(populated())).toBe(true);
  });

  it("reports failure rather than claiming a cleanup it could not do", () => {
    const stubborn = {
      getItem: () => "{}",
      setItem: () => {},
      removeItem: () => {}
    };

    expect(scrubOfflineState(stubborn)).toBe(false);
  });
});
