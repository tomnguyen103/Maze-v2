import { describe, expect, it } from "vitest";
import {
  offlineIdempotencyKey,
  OFFLINE_UNVERIFIED_LABEL,
  PENDING_VERIFICATION_LABEL,
  reconcileOfflineRun
} from "../src/game/offline-continuity.js";

const RUN = {
  runId: "offline_run_01J1MOSSWATCH"
};

describe("Verification labels", () => {
  it("starts Pending verification and clears on a successful replay", () => {
    const pending = reconcileOfflineRun({ outcome: null });
    expect(pending).toMatchObject({
      label: PENDING_VERIFICATION_LABEL,
      retry: true,
      discardDetailedLog: false
    });

    const accepted = reconcileOfflineRun({ outcome: { status: "accepted" } });
    expect(accepted).toMatchObject({
      verification: "verified",
      label: "",
      discardDetailedLog: true,
      cloudWritten: true
    });
  });

  it("leaves a terminal rejection Offline—unverified with no cloud change", () => {
    for (const status of ["rejected", "expired", "invalid"]) {
      expect(
        reconcileOfflineRun({
          outcome: { status: /** @type {"rejected"} */ (status) }
        })
      ).toEqual({
        verification: "unverified",
        label: OFFLINE_UNVERIFIED_LABEL,
        discardDetailedLog: true,
        retry: false,
        cloudWritten: false
      });
    }
  });

  it("uses the exact wording the contract fixes", () => {
    expect(PENDING_VERIFICATION_LABEL).toBe("Pending verification");
    expect(OFFLINE_UNVERIFIED_LABEL).toBe("Offline—unverified");
  });

  it("keeps the log and retries when transport fails, resolving nothing", () => {
    expect(
      reconcileOfflineRun({ outcome: null, transportFailed: true })
    ).toMatchObject({
      verification: "pending",
      discardDetailedLog: false,
      retry: true,
      cloudWritten: false
    });
  });

  it("reports no second cloud write for a duplicate acceptance", () => {
    expect(
      reconcileOfflineRun({ outcome: { status: "accepted", duplicate: true } })
    ).toMatchObject({ verification: "verified", cloudWritten: false });
  });

  it("mints one idempotency key per Run, whatever the attempt", () => {
    expect(offlineIdempotencyKey(RUN.runId)).toBe(
      `offline_${RUN.runId}`
    );
    expect(offlineIdempotencyKey(RUN.runId)).toBe(
      offlineIdempotencyKey(RUN.runId)
    );
  });
});
