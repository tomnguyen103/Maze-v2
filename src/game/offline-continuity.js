/**
 * The Continue Offline player flow, per ADRs 0034 and 0035.
 *
 * The label an Explorer sees is always the truth about verification, never an
 * optimistic guess.
 *
 * @typedef {import("../../shared/offline-receipt.js").OfflineReceipt} OfflineReceipt
 * @typedef {"pending" | "verified" | "unverified"} VerificationState
 */

export const PENDING_VERIFICATION_LABEL = "Pending verification";
export const OFFLINE_UNVERIFIED_LABEL = "Offline—unverified";

/** @param {VerificationState} state */
export function verificationLabel(state) {
  if (state === "pending") {
    return PENDING_VERIFICATION_LABEL;
  }
  return state === "unverified" ? OFFLINE_UNVERIFIED_LABEL : "";
}

/**
 * Reconciles one reconnect. The label is derived from the server's answer, and
 * the detailed log is deleted the moment verification resolves either way —
 * success or terminal rejection. A transport failure resolves nothing, so the
 * log stays and the retry reuses the same idempotency key.
 *
 * @param {{
 *   outcome: {
 *     status: "accepted" | "rejected" | "expired" | "invalid",
 *     duplicate?: boolean
 *   } | null,
 *   transportFailed?: boolean
 * }} reconciliation
 * @returns {{
 *   verification: VerificationState,
 *   label: string,
 *   discardDetailedLog: boolean,
 *   retry: boolean,
 *   cloudWritten: boolean
 * }}
 */
export function reconcileOfflineRun({ outcome, transportFailed = false }) {
  if (transportFailed || !outcome) {
    return {
      verification: "pending",
      label: PENDING_VERIFICATION_LABEL,
      discardDetailedLog: false,
      retry: true,
      cloudWritten: false
    };
  }
  if (outcome.status === "accepted") {
    return {
      verification: "verified",
      label: "",
      discardDetailedLog: true,
      retry: false,
      cloudWritten: outcome.duplicate !== true
    };
  }
  // Rejected, expired, and invalid are all terminal: the Run keeps its local
  // memory and its honest label, and nothing cloud-side moved.
  return {
    verification: "unverified",
    label: OFFLINE_UNVERIFIED_LABEL,
    discardDetailedLog: true,
    retry: false,
    cloudWritten: false
  };
}

/**
 * One key per Run, minted once and reused by every retry. Deriving it from the
 * Run rather than from the attempt is what makes a retry idempotent instead of
 * merely usually harmless.
 *
 * @param {string} runId
 */
export function offlineIdempotencyKey(runId) {
  return `offline_${runId}`;
}
