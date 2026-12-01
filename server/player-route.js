import {
  ClientOutdatedError,
  InputError,
  validateProfileInput,
  validateScorePartition,
  validateScoreSubmission
} from "./player-validation.js";
import { answerDeletedUser } from "./deleted-user-guard.js";
import { setRetryAfter } from "./http-retry.js";
import { safeErrorName } from "./safe-error-log.js";
import { UNMETERED } from "./rate-limit-config.js";
import { sendRateLimited } from "./rate-limit-request.js";
import { URL } from "node:url";
import {
  ClassroomAccessDeniedError,
  ClassroomContextError,
  classroomIdFromRequest
} from "./classroom-context.js";
import { getDifficultyBand } from "../src/questions/quest-levels.js";
import { createOfflineContentPack } from "./offline-content-pack.js";
import {
  RUN_REPLAY_LIMITS,
  ReplayInputError,
  TrustedReplayContentError,
  offlineReplayConfigFor,
  verifyOfflineRunReplay
} from "./run-replay.js";
import { acceptsRevision } from "./ruleset-generation-2.js";

const MAX_BODY_BYTES = 16 * 1024;
const GUEST_REPLAY_OWNER_ID = "guest-replay";

/** A refusal with a stable machine code for the client. */
class ScoreRefusal extends Error {
  /** @param {number} status @param {string} code @param {string} message */
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const runGrantMissing = () =>
  new ScoreRefusal(
    403,
    "run-grant-missing",
    "This Run has no Run Grant, so it cannot enter a Scoreboard."
  );

/** @param {import("node:http").ServerResponse} response */
function noStore(response) {
  response.setHeader("cache-control", "no-store");
}

/**
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 * @param {unknown} body
 */
function sendJson(response, status, body) {
  response.statusCode = status;
  setRetryAfter(response, status);
  response.setHeader("content-type", "application/json; charset=utf-8");
  noStore(response);
  response.end(JSON.stringify(body));
}

/**
 * @param {import("node:http").IncomingMessage} request
 * @param {number} [maxBytes]
 */
async function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += buffer.length;
    if (bytes > maxBytes) {
      throw new InputError("Request body is too large.");
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new InputError("Request body must be valid JSON.");
  }
}

/** @param {Record<string, unknown> | null} profile */
function publicProfile(profile) {
  if (!profile) {
    return null;
  }
  return {
    username: profile.username,
    explorerPalette: profile.explorerPalette,
    playgroundPalette: profile.playgroundPalette
  };
}

/** @param {Record<string, unknown>} entry */
function publicScoreEntry(entry) {
  return {
    ...(Number.isInteger(entry.rank) ? { rank: entry.rank } : {}),
    username: entry.username,
    score: entry.score,
    levelId: entry.levelId,
    labyrinthNumber: entry.labyrinthNumber,
    moves: entry.moves,
    elapsedMs: entry.elapsedMs
  };
}

/** @param {unknown} error */
function isUniqueViolation(error) {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "23505"
  );
}

/**
 * @param {{
 *   store: {
 *     getProfile: (userId: string) => Promise<Record<string, unknown> | null>,
 *     saveProfile: (
 *       userId: string,
 *       profile: {
 *         username: string,
 *         usernameKey: string,
 *         explorerPalette: string,
 *         playgroundPalette: string
 *       }
 *     ) => Promise<Record<string, unknown>>,
 *     getLeaderboard: (partition: {
 *       atlasRegionId: string,
 *       rulesetRevision: string
 *     }) => Promise<{
 *       entries: Record<string, unknown>[],
 *       globalMaxScore: number
 *     }>,
 *     submitScore: (
     *       userId: string,
     *       run: ReturnType<typeof import("./player-validation.js").validateScoreInput>,
     *       classroomId?: string | null
 *     ) => Promise<{
 *       entry: Record<string, unknown>,
 *       duplicate: boolean
 *     }>,
 *     getClassroomRunGrant?: (
 *       userId: string,
 *       classroomId: string,
 *       runId: string
 *     ) => Promise<{
 *       runId: string,
 *       labyrinthNumber: number,
 *       status: string,
 *       levelId: string
 *     } | null>
 *   },
 *   getUserId: (
 *     request: import("node:http").IncomingMessage
 *   ) => string | null | Promise<string | null>,
 *   recordAudit?: import("./audit.js").RecordAudit,
 *   rateLimit?: import("./rate-limit-request.js").RateLimit,
 *   accessFor?: (
 *     request: import("node:http").IncomingMessage,
 *     userId: string
 *   ) => Promise<{ role: string, permissions: string[] }>,
 *   enforcementEnabled?: boolean,
 *   getRunGrant?: (userId: string, runId: string) => Promise<{
 *     seed: string,
 *     levelId: string,
 *     labyrinthNumber: number
 *   } | null>,
 *   questionPackFor?: (
 *     actionLog: unknown,
 *     scope: { levelId: string, difficultyBand: string }
 *   ) => Promise<{
 *     questionForRevision: (revisionId: string) => unknown
 *   }>,
 *   revisionGate?: Parameters<typeof acceptsRevision>[2]
 * }} dependencies
 */
export function createPlayerApiHandler({
  store,
  getUserId,
  recordAudit = async () => {},
  rateLimit = async () => UNMETERED,
  accessFor = async () => ({ role: "player", permissions: [] }),
  enforcementEnabled = false,
  getRunGrant = async () => null,
  questionPackFor = async (_actionLog, scope) =>
    createOfflineContentPack("score-replay", [], scope),
  // No successors by default, so every revision passes.
  revisionGate = { accept: async () => "off", successors: [] }
}) {
  /**
   * B-31 and V1b: with enforcement on, a Run needs the grant that admitted it.
   *
   * @param {string} userId
   * @param {ReturnType<typeof validateScoreSubmission>} submission
   * @param {string | null} classroomId
   */
  async function assertRunGrant(userId, submission, classroomId) {
    if (!submission.runId) {
      throw runGrantMissing();
    }
    if (classroomId !== null) {
      const grant = await store.getClassroomRunGrant?.(
        userId,
        classroomId,
        submission.runId
      );
      if (
        !grant ||
        grant.status === "defeated" ||
        grant.labyrinthNumber !== submission.labyrinthNumber ||
        grant.levelId !== submission.levelId
      ) {
        throw runGrantMissing();
      }
      return;
    }
    const grant = await getRunGrant(userId, submission.runId);
    if (
      !grant ||
      grant.seed !== submission.seed ||
      grant.levelId !== submission.levelId ||
      grant.labyrinthNumber !== submission.labyrinthNumber
    ) {
      throw runGrantMissing();
    }
  }

  /**
   * B-04: the Score Entry holds what the server replay derives, never a claim.
   *
   * @param {ReturnType<typeof validateScoreSubmission>} submission
   */
  async function replayScore(submission) {
    let replay;
    try {
      const difficultyBand = getDifficultyBand(submission.labyrinthNumber).id;
      const pack = await questionPackFor(submission.actionLog, {
        levelId: submission.levelId,
        difficultyBand
      });
      replay = verifyOfflineRunReplay(submission.actionLog, {
        seed: submission.seed,
        config: offlineReplayConfigFor(
          submission.levelId,
          submission.labyrinthNumber,
          submission.rulesetRevision
        ),
        questionForRevision: (revisionId) =>
          /** @type {ReturnType<Parameters<typeof verifyOfflineRunReplay>[1]["questionForRevision"]>} */ (
            pack.questionForRevision(revisionId)
          )
      });
    } catch (error) {
      if (error instanceof TrustedReplayContentError) {
        throw new ScoreRefusal(
          503,
          "replay-content-unavailable",
          "Score verification is unavailable. Try again shortly."
        );
      }
      if (error instanceof ReplayInputError) {
        throw new ScoreRefusal(400, "replay-rejected", error.message);
      }
      throw error;
    }
    if (replay.status !== "won") {
      throw new ScoreRefusal(
        400,
        "replay-rejected",
        "Only escaped runs can enter the Global Scoreboard."
      );
    }
    const run = {
      idempotencyKey: submission.idempotencyKey,
      levelId: submission.levelId,
      labyrinthNumber: submission.labyrinthNumber,
      seed: submission.seed,
      wardensDefeated: replay.wardensDefeated,
      echoesCollected: replay.echoesCollected,
      moves: replay.moves,
      elapsedMs: replay.elapsedMs,
      escaped: true,
      atlasRegionId: submission.atlasRegionId,
      rulesetRevision: submission.rulesetRevision
    };
    // The engine owns the score: gen1 sums Echoes, Wardens and the Gate, gen2 uses the rule 11 formula.
    return { ...run, score: replay.score };
  }
  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} next
   */
  return async function playerApiHandler(request, response, next) {
    const url = new URL(request.url ?? "", "http://local");
    if (
      !["/api/profile", "/api/leaderboard", "/api/scores"].includes(
        url.pathname
      )
    ) {
      next?.();
      return;
    }

    try {
      if (url.pathname === "/api/leaderboard") {
        if (request.method !== "GET") {
          response.setHeader("allow", "GET");
          sendJson(response, 405, { error: "Use GET for the Global Scoreboard." });
          return;
        }
        const partition = validateScorePartition({
          atlasRegionId: url.searchParams.get("region"),
          rulesetRevision: url.searchParams.get("rules")
        });
        // Metered before the read, not after: the cost this budget exists to
        // bound is the query itself.
        const leaderboardDecision = await rateLimit(
          "leaderboard.read",
          request,
          null
        );
        if (!leaderboardDecision.allowed) {
          sendRateLimited(
            response,
            leaderboardDecision,
            "The Global Scoreboard is busy. Try again shortly."
          );
          return;
        }
        const leaderboard = await store.getLeaderboard(partition);
        sendJson(response, 200, {
          entries: leaderboard.entries.map(publicScoreEntry),
          globalMaxScore: leaderboard.globalMaxScore,
          partition,
          verification: "casual-v1"
        });
        return;
      }

      const userId = await getUserId(request);
      if (!userId) {
        sendJson(response, 401, { error: "Sign in to continue." });
        return;
      }

      if (url.pathname === "/api/profile") {
        if (request.method === "GET") {
          sendJson(response, 200, {
            profile: publicProfile(await store.getProfile(userId)),
            // For hiding UI only. Every guarded route re-checks server-side.
            access: await accessFor(request, userId)
          });
          return;
        }
        if (request.method === "PUT") {
          const decision = await rateLimit("profile.write", request, userId);
          if (!decision.allowed) {
            sendRateLimited(
              response,
              decision,
              "Too many Player Profile changes. Try again shortly."
            );
            return;
          }
          const profile = validateProfileInput(await readJsonBody(request));
          const before = publicProfile(await store.getProfile(userId));
          const after = publicProfile(await store.saveProfile(userId, profile));
          await recordAudit(request, {
            actorId: userId,
            action: "profile.update",
            resource: { type: "player_profile", id: userId },
            before,
            after
          });
          sendJson(response, 200, { profile: after });
          return;
        }
        response.setHeader("allow", "GET, PUT");
        sendJson(response, 405, { error: "Use GET or PUT for Player Profiles." });
        return;
      }

      if (request.method !== "POST") {
        response.setHeader("allow", "POST");
        sendJson(response, 405, { error: "Use POST for Run Scores." });
        return;
      }
      const decision = await rateLimit("score.submit", request, userId);
      if (!decision.allowed) {
        sendRateLimited(
          response,
          decision,
          "Too many Run Score submissions. Try again shortly."
        );
        return;
      }
      if (!(await store.getProfile(userId))) {
        sendJson(response, 409, {
          error: "Create a username before submitting a score."
        });
        return;
      }
      const body = await readJsonBody(request, RUN_REPLAY_LIMITS.maxOfflineBytes);
      // Accept runs before any normalizer or write: a successor must not reach the CHECK.
      // A non-string field skips the gate; the validator answers it with 400.
      const verdict =
        typeof body?.rulesetRevision === "string" &&
        typeof body.atlasRegionId === "string"
          ? await acceptsRevision(body.rulesetRevision, body.atlasRegionId, revisionGate)
          : "accept";
      if (verdict === "refuse") {
        throw new ScoreRefusal(
          400,
          "ruleset-not-open",
          "This ruleset revision is not open for scores."
        );
      }
      if (verdict === "retry") {
        throw new ScoreRefusal(
          503,
          "ruleset-unavailable",
          "Score verification is unavailable. Try again shortly."
        );
      }
      let submission;
      try {
        submission = validateScoreSubmission(body);
      } catch (error) {
        if (error instanceof ClientOutdatedError) {
          throw new ScoreRefusal(400, "client-outdated", error.message);
        }
        throw error;
      }
      const classroomId = classroomIdFromRequest(request);
      if (
        submission.replayOwnerId !== null &&
        (submission.replayOwnerId === GUEST_REPLAY_OWNER_ID ||
          submission.replayOwnerId !== userId)
      ) {
        throw new ScoreRefusal(
          403,
          "replay-owner-mismatch",
          "This Run Replay belongs to a guest or another Explorer."
        );
      }
      if (enforcementEnabled) {
        await assertRunGrant(userId, submission, classroomId);
      }
      const run = await replayScore(submission);
      const result = await store.submitScore(userId, run, classroomId);
      const verification = result.duplicate
        ? "existing-entry"
        : "verified-replay-v2";
      await recordAudit(request, {
        actorId: userId,
        action: "score.submit",
        resource: { type: "score_entry", id: userId },
        after: {
          duplicate: result.duplicate,
          labyrinthNumber: result.entry.labyrinthNumber,
          levelId: result.entry.levelId,
          score: result.entry.score,
          verification
        }
      });
      sendJson(response, result.duplicate ? 200 : 201, {
        entry: publicScoreEntry(result.entry),
        duplicate: result.duplicate,
        verification
      });
    } catch (error) {
      if (answerDeletedUser(error, response)) {
        return;
      }
      if (error instanceof ScoreRefusal) {
        sendJson(response, error.status, { error: error.message, code: error.code });
        return;
      }
      if (
        error instanceof InputError ||
        isUniqueViolation(error) ||
        error instanceof ClassroomContextError
      ) {
        sendJson(
          response,
          error instanceof InputError ||
            error instanceof ClassroomContextError
            ? 400
            : 409,
          {
          error:
            error instanceof InputError ||
            error instanceof ClassroomContextError
              ? error.message
              : "That username is already in use."
          }
        );
        return;
      }
      if (error instanceof ClassroomAccessDeniedError) {
        sendJson(response, 403, { error: error.message });
        return;
      }
      console.error("[players] API request failed", {
        name: safeErrorName(error)
      });
      sendJson(response, 500, {
        error: "Player services are unavailable. Guest play still works."
      });
    }
  };
}
