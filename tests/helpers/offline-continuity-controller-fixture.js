/** @typedef {{ runId: string, seed: string, levelId: string, labyrinthNumber: number, rulesetRevision: string, contentPackHash: string, questId?: string }} TestRunIdentity */

export function createStorage() {
  /** @type {Map<string, string>} */
  const values = new Map();
  return {
    getItem: /** @param {string} key */ (key) => values.get(key) ?? null,
    setItem: /** @param {string} key @param {string} value */ (key, value) =>
      values.set(key, value),
    removeItem: /** @param {string} key */ (key) => values.delete(key),
    dump: () => Object.fromEntries(values)
  };
}

/** @param {ReturnType<typeof import("../../src/game/engine-gen1/game-session.js").createRun>} run @returns {TestRunIdentity} */
export function createRunIdentity(run) {
  return {
    runId: "run_offline_controller_01",
    seed: run.seed,
    levelId: "bright-start",
    labyrinthNumber: 1,
    rulesetRevision: run.ruleset.revision,
    contentPackHash: "pack-v1"
  };
}

/**
 * @param {TestRunIdentity} identity
 * @returns {import("../../shared/offline-receipt.js").OfflineReceipt}
 */
export function createReceipt(identity) {
  return /** @type {import("../../shared/offline-receipt.js").OfflineReceipt} */ ({
    schema: "echo-maze-offline-receipt/1",
    algorithm: "ecdsa-p256-sha256",
    keyId: "test-key",
    binding: {
      runId: identity.runId,
      playerId: "user_offline_01",
      deviceInstallationHash: "device-hash",
      seed: identity.seed,
      levelId: identity.levelId,
      labyrinthNumber: identity.labyrinthNumber,
      rulesetRevision: identity.rulesetRevision,
      contentPackHash: identity.contentPackHash,
      ...(identity.questId ? { questId: identity.questId } : {}),
      issuedAt: "2026-08-01T12:00:00.000Z",
      playExpiresAt: "2026-08-08T12:00:00.000Z",
      submissionExpiresAt: "2026-08-10T12:00:00.000Z"
    },
    signature: "test-signature"
  });
}

export function createAssetPackage() {
  return {
    version: "pack-v1",
    assets: [
      { url: "/play.js", scope: "public" },
      { url: "/content/bright-start.json", scope: "account" }
    ]
  };
}
