import { URL } from "node:url";
import { classroomIdFromRequest } from "./classroom-context.js";
import { getQuestRunRuleset } from "../src/game/run-ruleset.js";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-revisions.js";
import { acceptsRevision } from "./ruleset-generation-2.js";
import { offlineReceiptWindows } from "../shared/offline-receipt.js";
import {
  OfflineDeviceInputError,
  validateOfflineDeviceInstallationNonce
} from "./offline-device.js";
import {
  RunAccessInputError,
  validateRunRequest
} from "./run-access-route.js";
import { answerDeletedUser } from "./deleted-user-guard.js";
import { questIdentityMatches } from "../shared/quest-identity.js";
import { setRetryAfter } from "./http-retry.js";
import { UNMETERED } from "./rate-limit-config.js";
import { sendRateLimited } from "./rate-limit-request.js";

export const OFFLINE_RECEIPT_PATH = "/api/offline/receipt";
export const OFFLINE_RECEIPT_PATHS = new Set([OFFLINE_RECEIPT_PATH]);

const MAX_BODY_BYTES = 8 * 1024;

/** @typedef {"bright-start" | "trail-scout" | "maze-master"} OfflineLevelId */
/** @typedef {{
 *   runId: string,
 *   playerId: string | null,
 *   questId?: string,
 *   deviceInstallationHash: string,
 *   seed: string,
 *   levelId: OfflineLevelId,
 *   labyrinthNumber: number,
 *   rulesetRevision: string,
 *   contentPackHash: string,
 *   learningDeckId?: string,
 *   learningDeckRevision?: string,
 *   initialQuestionOrdinal?: number,
 *   initialUsedQuestionIds?: string[]
 * }} OfflineReceiptFields */
/** @typedef {OfflineReceiptFields & {
 *   issuedAt: string,
 *   playExpiresAt: string,
 *   submissionExpiresAt: string
 * }} OfflineStoredReceipt */
/** @typedef {OfflineReceiptFields & { classroomId: string | null, questId: string }} OfflineReceiptAdmission */

/** @param {import("node:http").ServerResponse} response */
function noStore(response) {
  response.setHeader("cache-control", "no-store");
}

/** @param {import("node:http").ServerResponse} response @param {number} status @param {unknown} body */
function sendJson(response, status, body) {
  response.statusCode = status;
  setRetryAfter(response, status);
  response.setHeader("content-type", "application/json; charset=utf-8");
  noStore(response);
  response.end(JSON.stringify(body));
}

/** @param {import("node:http").IncomingMessage} request */
async function readReceiptRequest(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_BODY_BYTES) {
      throw new RunAccessInputError("Request body is too large.");
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new RunAccessInputError("Request body must be valid JSON.");
  }
  const input =
    parsed && typeof parsed === "object"
      ? /** @type {Record<string, unknown>} */ (parsed)
      : {};
  if (
    typeof input.questId !== "string" ||
    !/^(quest|legacy)_[A-Za-z0-9_-]{7,92}$/.test(input.questId)
  ) {
    throw new RunAccessInputError("Quest ID is invalid.");
  }
  const run = validateRunRequest(input);
  return {
    ...run,
    rulesetRevision: input.rulesetRevision,
    questId: input.questId,
    deviceInstallationNonce: validateOfflineDeviceInstallationNonce(
      input.deviceInstallationNonce
    )
  };
}

/**
 * The receipt binds the revision the server derives from the Run Grant's own
 * Labyrinth Number. The request only confirms it: a missing, retired, or other
 * value is refused, so a client never chooses the ruleset its replay uses.
 * The successor of that revision also passes when the Accept gate is on.
 * It returns null when the gate cannot answer yet, so the caller retries.
 *
 * @param {unknown} requested
 * @param {number} grantLabyrinthNumber
 * @param {{ accept: () => Promise<"on" | "off" | "unknown">, successors: ReadonlyArray<{ atlasRegionId: string, revision: string }> } | undefined} revisionGate
 */
async function derivedRulesetRevision(requested, grantLabyrinthNumber, revisionGate) {
  /** @type {{ revision: string, atlasRegionId: string }} */
  let ruleset;
  try {
    ruleset = getQuestRunRuleset(grantLabyrinthNumber);
  } catch {
    // A Labyrinth with no Atlas Region ruleset is a bad request, not an outage.
    throw new RunAccessInputError("Ruleset revision is invalid.");
  }
  if (requested === ruleset.revision) {
    return ruleset.revision;
  }
  const successor = /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[ruleset.revision];
  // No gate means no Accept: a successor is refused.
  if (!revisionGate || typeof requested !== "string" || requested !== successor) {
    throw new RunAccessInputError("Ruleset revision is invalid.");
  }
  const verdict = await acceptsRevision(requested, ruleset.atlasRegionId, revisionGate);
  if (verdict === "retry") return null;
  if (verdict === "refuse") {
    throw new RunAccessInputError("Ruleset revision is invalid.");
  }
  return requested;
}

/**
 * @param {{
 *   getUserId: (request: import("node:http").IncomingMessage) => string | null | Promise<string | null>,
 *   getRunGrant: (userId: string, runId: string) => Promise<{
 *     runId: string,
 *     seed: string,
 *     levelId: string,
 *     labyrinthNumber: number
 *   } | null>,
 *   issueReceipt: (binding: OfflineStoredReceipt) => Promise<boolean>,
 *   readReceipt: (userId: string, runId: string, deviceHash: string) => Promise<{
 *     runId: string,
 *     playerId: string | null,
 *     questId?: string,
 *     deviceInstallationHash: string,
 *     seed: string,
 *     levelId: string,
 *     labyrinthNumber: number,
 *     rulesetRevision: string,
 *     contentPackHash: string,
 *     issuedAt: string | Date,
 *     playExpiresAt: string | Date,
 *     submissionExpiresAt: string | Date,
 *     learningDeckId?: string,
 *     learningDeckRevision?: string,
 *     initialQuestionOrdinal?: number,
 *     initialUsedQuestionIds?: string[]
 *   } | null>,
 *   getQuestProgress?: (userId: string) => Promise<{
 *     questId: string,
 *     levelId: string,
 *     labyrinthNumber: number,
 *     learningDeckId: string,
 *     learningDeckRevision: string,
 *     nextQuestionOrdinal: number,
 *     usedQuestionIds: string[]
 *   } | null>,
 *   signer: { issue: (admission: OfflineReceiptAdmission, options?: { issuedAt?: string }) => Record<string, unknown> },
 *   deviceHashFor: (nonce: string) => string,
 *   contentPackHash: string,
 *   assetPackage: { version: string, assets: { url: string, scope: "public" | "account" }[] },
 *   classroomIdFor?: (request: import("node:http").IncomingMessage) => string | null,
 *   rateLimit?: import("./rate-limit-request.js").RateLimit,
 *   revisionGate?: { accept: () => Promise<"on" | "off" | "unknown">, successors: ReadonlyArray<{ atlasRegionId: string, revision: string }> },
 *   now?: () => Date
 * }} dependencies
 */
export function createOfflineReceiptHandler({
  getUserId,
  getRunGrant,
  issueReceipt,
  readReceipt,
  getQuestProgress,
  signer,
  deviceHashFor,
  contentPackHash,
  assetPackage,
  classroomIdFor = classroomIdFromRequest,
  rateLimit = async () => UNMETERED,
  revisionGate,
  now = () => new Date()
}) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} next
   */
  return async function offlineReceiptHandler(request, response, next = undefined) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!OFFLINE_RECEIPT_PATHS.has(pathname)) {
      next?.();
      return;
    }
    try {
      if (request.method !== "POST") {
        response.setHeader("allow", "POST");
        sendJson(response, 405, { error: "Use POST for Offline Continuity." });
        return;
      }
      // Identity and the limiter come first, so an anonymous or throttled
      // caller never makes the server buffer and parse a body.
      const userId = await getUserId(request);
      if (!userId) {
        sendJson(response, 401, { error: "Sign in to continue." });
        return;
      }
      if (classroomIdFor(request)) {
        sendJson(response, 403, {
          error: "Classroom Runs cannot continue offline."
        });
        return;
      }
      const decision = await rateLimit("offline.receipt", request, userId);
      if (!decision.allowed) {
        sendRateLimited(
          response,
          decision,
          "Too many Offline Continuity requests. Try again shortly."
        );
        return;
      }
      const input = await readReceiptRequest(request);
      const grant = await getRunGrant(userId, input.runId);
      if (
        !grant ||
        grant.runId !== input.runId ||
        grant.seed !== input.seed ||
        grant.levelId !== input.levelId ||
        Number(grant.labyrinthNumber) !== input.labyrinthNumber
      ) {
        sendJson(response, 409, {
          error: "The Run is not admitted for Offline Continuity."
        });
        return;
      }
      const rulesetRevision = await derivedRulesetRevision(
        input.rulesetRevision,
        Number(grant.labyrinthNumber),
        revisionGate
      );
      if (rulesetRevision === null) {
        sendJson(response, 503, {
          error: "The ruleset check is not ready. Try again shortly."
        });
        return;
      }
      let questBinding = null;
      if (!getQuestProgress) {
        sendJson(response, 503, {
          error: "The Quest Progress is not ready for Offline Continuity."
        });
        return;
      }
      const progress = await getQuestProgress(userId);
      if (
        !progress ||
        typeof progress.questId !== "string" ||
        progress.questId !== input.questId ||
        progress.levelId !== grant.levelId ||
        Number(progress.labyrinthNumber) !== Number(grant.labyrinthNumber) ||
        typeof progress.learningDeckId !== "string" ||
        typeof progress.learningDeckRevision !== "string" ||
        !Number.isSafeInteger(progress.nextQuestionOrdinal) ||
        !Array.isArray(progress.usedQuestionIds) ||
        progress.usedQuestionIds.some((id) => typeof id !== "string")
      ) {
        sendJson(response, 409, {
          error: "The Quest Progress is not ready for Offline Continuity."
        });
        return;
      }
      questBinding = {
        questId: progress.questId,
        learningDeckId: progress.learningDeckId,
        learningDeckRevision: progress.learningDeckRevision,
        initialQuestionOrdinal: progress.nextQuestionOrdinal,
        initialUsedQuestionIds: [...progress.usedQuestionIds]
      };
      const deviceInstallationHash = deviceHashFor(input.deviceInstallationNonce);
      const issuedAt = now().toISOString();
      const windows = offlineReceiptWindows(issuedAt);
      const issued = await issueReceipt({
        runId: input.runId,
        playerId: userId,
        deviceInstallationHash,
        seed: input.seed,
        levelId: input.levelId,
        labyrinthNumber: input.labyrinthNumber,
        rulesetRevision,
        contentPackHash,
        issuedAt,
        ...windows,
        ...(questBinding ?? {})
      });
      const stored = await readReceipt(
        userId,
        input.runId,
        deviceInstallationHash
      );
      if (
        stored &&
        stored.deviceInstallationHash !== deviceInstallationHash
      ) {
        sendJson(response, 409, {
          error: "The Run is already bound to another device."
        });
        return;
      }
      if (
        stored &&
        !questIdentityMatches(stored.questId, input.questId)
      ) {
        sendJson(response, 409, {
          error: "The Run is bound to another Quest."
        });
        return;
      }
      if (!stored) {
        sendJson(
          response,
          issued ? 503 : 409,
          issued
            ? { error: "Offline Continuity could not persist this Run." }
            : { error: "The Run is already bound to another device." }
        );
        return;
      }
      const storedQuestId = stored.questId ?? input.questId;
      const receipt = signer.issue(
        {
          runId: stored.runId,
          playerId: stored.playerId,
          classroomId: null,
          questId: storedQuestId,
          deviceInstallationHash: stored.deviceInstallationHash,
          seed: stored.seed,
          levelId: /** @type {OfflineLevelId} */ (stored.levelId),
          labyrinthNumber: Number(stored.labyrinthNumber),
          rulesetRevision: stored.rulesetRevision,
          contentPackHash: stored.contentPackHash,
          ...(typeof stored.learningDeckId === "string"
            ? {
                learningDeckId: stored.learningDeckId,
                learningDeckRevision: stored.learningDeckRevision,
                initialQuestionOrdinal: stored.initialQuestionOrdinal,
                initialUsedQuestionIds: stored.initialUsedQuestionIds
              }
            : {})
        },
        { issuedAt: new Date(stored.issuedAt).toISOString() }
      );
      sendJson(response, issued ? 201 : 200, { receipt, assetPackage });
    } catch (error) {
      if (answerDeletedUser(error, response)) {
        return;
      }
      if (
        error instanceof RunAccessInputError ||
        error instanceof OfflineDeviceInputError
      ) {
        sendJson(response, 400, { error: error.message });
        return;
      }
      if (error instanceof Error && error.name === "ClassroomContextError") {
        sendJson(response, 400, { error: error.message });
        return;
      }
      sendJson(response, 503, {
        error: "Offline Continuity could not be issued. Try again."
      });
    }
  };
}


/** @param {string} [message] */
export function createUnavailableOfflineReceiptHandler(
  message = "Offline Continuity is not configured."
) {
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} [next]
   */
  return async function unavailableOfflineReceiptHandler(
    request,
    response,
    next = undefined
  ) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (!OFFLINE_RECEIPT_PATHS.has(pathname)) {
      next?.();
      return;
    }
    sendJson(response, 503, { error: message });
  };
}
