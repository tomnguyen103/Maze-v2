import {
  offlineSubmissionOpen,
  receiptBindingMatches
} from "../shared/offline-receipt.js";
import { createOfflineQuestionSequence } from "./offline-content-pack.js";
import {
  ReplayInputError,
  TrustedReplayContentError,
  verifyOfflineRunReplay
} from "./run-replay.js";
import { reviewedQuestionForId } from "../src/learning/lantern-journal.js";
import {
  getQuestContentPackId,
  QUEST_II_CONTENT_PACK_ID
} from "../src/game/quest-content.js";

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_-]{12,128}$/;

/**
 * Accepting an offline Run, per ADR 0035.
 *
 * The order here is the whole guarantee. A signature is checked before a
 * binding, a binding before a window, a window before a replay, and the replay
 * before anything at all is written. Nothing reaches Cloud Quest Progress, the
 * Lantern Journal, or a shared score except through a replay that reproduced
 * the Run exactly — a valid receipt on its own proves the Run was admitted,
 * never that the outcome the browser claims is true.
 *
 * @typedef {import("../shared/offline-receipt.js").OfflineReceipt} OfflineReceipt
 * @typedef {{
 *   status: "accepted" | "rejected" | "expired" | "invalid",
 *   duplicate: boolean,
 *   result?: ReturnType<typeof verifyOfflineRunReplay>,
 *   reason?: string
 * }} OfflineSubmissionOutcome
 */

/**
 * Keeps the idempotency snapshot sufficient to retry cloud Journal effects
 * without retaining Question ids, selected options, or the detailed replay.
 *
 * @param {ReturnType<typeof verifyOfflineRunReplay> & { journalEvents?: { questionId: string, topicId: string, learningObjectiveId: string, difficultyBand: string, outcome: "correct" | "wrong" | "hint" | "skip" }[] }} result
 * @param {string | undefined} questId
 */
function compactReplayResult(result, questId) {
  const summary = new Map();
  const questII =
    getQuestContentPackId(questId) === QUEST_II_CONTENT_PACK_ID;
  for (const event of result.journalEvents ?? []) {
    const journalQuestion = reviewedQuestionForId(event.questionId);
    if (
      !journalQuestion ||
      typeof event.topicId !== "string" ||
      typeof event.learningObjectiveId !== "string" ||
      typeof event.difficultyBand !== "string" ||
      journalQuestion.topicId !== event.topicId ||
      journalQuestion.learningObjectiveId !== event.learningObjectiveId ||
      journalQuestion.difficultyBand !== event.difficultyBand ||
      !["correct", "wrong", "hint", "skip"].includes(event.outcome)
    ) {
      continue;
    }
    const challengeKind = /^quest-ii-capstone-/u.test(event.questionId)
      ? "gate-warden"
      : undefined;
    const key = JSON.stringify([
      questId,
      event.topicId,
      event.learningObjectiveId,
      event.difficultyBand,
      event.outcome,
      challengeKind
    ]);
    const current = summary.get(key) ?? {
      ...(questII && typeof questId === "string" ? { questId } : {}),
      ...(challengeKind ? { challengeKind } : {}),
      topicId: event.topicId,
      learningObjectiveId: event.learningObjectiveId,
      difficultyBand: event.difficultyBand,
      outcome: event.outcome,
      count: 0
    };
    current.count += 1;
    summary.set(key, current);
  }
  return {
    status: result.status,
    seed: result.seed,
    score: result.score,
    wardensDefeated: result.wardensDefeated,
    echoesCollected: result.echoesCollected,
    moves: result.moves,
    elapsedMs: result.elapsedMs,
    ...(summary.size > 0 ? { journalSummary: [...summary.values()] } : {})
  };
}

/**
 * @param {{
 *   verifyReceipt: (receipt: unknown) => (
 *     { valid: true } | { valid: false, reason: string }
 *   ),
 *   loadReceipt: (runId: string, deviceInstallationHash: string) => Promise<{
 *     runId: string,
 *     playerId: string | null,
 *     deviceInstallationHash: string,
 *     seed: string,
 *     levelId: string,
 *     labyrinthNumber: number,
 *     rulesetRevision: string,
 *     contentPackHash: string,
 *     questId?: string,
 *     issuedAt: string,
 *     playExpiresAt: string,
 *     submissionExpiresAt: string,
 *     learningDeckId?: string,
 *     learningDeckRevision?: string,
 *     initialQuestionOrdinal?: number,
 *     initialUsedQuestionIds?: string[]
 *   } | null>,
 *   labyrinthConfigFor: (
 *     levelId: string,
 *     labyrinthNumber: number,
 *     rulesetRevision: string
 *   ) => Parameters<typeof verifyOfflineRunReplay>[1]["config"],
 *   contentPackFor: (stored: {
 *     levelId: string,
 *     labyrinthNumber: number,
 *     contentPackHash: string,
 *     issuedAt: string
 *   }, actionLog: unknown, terminalAt: Date) => Promise<{
 *     hash: string,
 *     questionForRevision: Parameters<
 *       typeof verifyOfflineRunReplay
 *     >[1]["questionForRevision"]
 *     publishedQuestionRevisions?: {
 *       question: ReturnType<typeof import("../src/questions/question-bank.js")["getBundledQuestion"]>,
 *       levelId: string,
 *       difficultyBand: string,
 *       questionOrdinal: number
 *     }[]
 *   } | null>,
 *   recordSubmission: (submission: {
 *     idempotencyKey: string,
 *     runId: string,
 *     accepted: boolean,
 *     outcome: "won" | "lost",
 *     score: number,
 *     moves: number,
 *     elapsedMs: number,
 *     replayResult?: ReturnType<typeof verifyOfflineRunReplay> & {
 *       journalEvents?: {
 *         questionId: string,
 *         topicId: string,
 *         learningObjectiveId: string,
 *         difficultyBand: string,
 *         outcome: "correct" | "wrong" | "hint" | "skip"
 *       }[]
 *       journalSummary?: {
 *         questId?: string,
 *         challengeKind?: "gate-warden",
 *         topicId: string,
 *         learningObjectiveId: string,
 *         difficultyBand: string,
 *         outcome: "correct" | "wrong" | "hint" | "skip",
 *         count: number
 *       }[]
 *     }
 *   }) => Promise<{
 *     state: "recorded" | "duplicate" | "no-live-receipt",
 *     recorded?: {
 *       accepted: boolean,
 *       outcome: "won" | "lost",
 *       score: number,
 *       moves: number,
 *       elapsedMs: number,
 *       idempotencyKey: string,
 *       result?: ReturnType<typeof verifyOfflineRunReplay> & {
 *         journalEvents?: {
 *           questionId: string,
 *           topicId: string,
 *           learningObjectiveId: string,
 *           difficultyBand: string,
 *           outcome: "correct" | "wrong" | "hint" | "skip"
 *         }[]
 *         journalSummary?: {
 *           questId?: string,
 *           challengeKind?: "gate-warden",
 *           topicId: string,
 *           learningObjectiveId: string,
 *           difficultyBand: string,
 *           outcome: "correct" | "wrong" | "hint" | "skip",
 *           count: number
 *         }[]
 *       }
 *     } | null
 *   }>,
 *   completeSubmission: (idempotencyKey: string) => Promise<void>,
 *   pendingApply?: (idempotencyKey: string) => Promise<boolean>,
 *   findRejectedRun?: (runId: string) => Promise<boolean>,
 *   findRecordedSubmission?: (idempotencyKey: string) => Promise<{
 *     runId: string,
 *     accepted: boolean,
 *     applied: boolean,
 *     result: Record<string, unknown> | null
 *   } | null>,
 *   applyCloudOutcome: (outcome: {
 *     runId: string,
 *     playerId: string | null,
 *     receipt: {
 *       runId: string,
 *       playerId: string | null,
 *       deviceInstallationHash: string,
 *       seed: string,
 *       levelId: string,
 *       labyrinthNumber: number,
 *       rulesetRevision: string,
 *       contentPackHash: string,
 *       questId?: string,
 *       issuedAt: string,
 *       playExpiresAt: string,
 *       submissionExpiresAt: string
 *     },
 *     result: ReturnType<typeof verifyOfflineRunReplay> & {
 *       journalEvents?: {
 *         questionId: string,
 *         topicId: string,
 *         learningObjectiveId: string,
 *         difficultyBand: string,
 *         outcome: "correct" | "wrong" | "hint" | "skip"
 *       }[]
 *     }
 *   }) => Promise<void>,
 *   now?: () => Date
 * }} dependencies
 */
export function createOfflineSubmissionService({
  verifyReceipt,
  loadReceipt,
  labyrinthConfigFor,
  contentPackFor,
  recordSubmission,
  completeSubmission,
  pendingApply = async () => false,
  findRecordedSubmission = async () => null,
  findRejectedRun = async () => false,
  applyCloudOutcome,
  now = () => new Date()
}) {
  /**
   * Finishes the first accepted outcome the ledger holds for a Run: it only
   * applies it to cloud state when that write never completed.
   *
   * @param {Parameters<typeof applyCloudOutcome>[0]["receipt"]} stored
   * @param {{ idempotencyKey: string, result?: unknown }} recorded
   * @returns {Promise<OfflineSubmissionOutcome>}
   */
  async function resumeRecorded(stored, recorded) {
    const result = /** @type {ReturnType<typeof verifyOfflineRunReplay>} */ (
      recorded.result
    );
    if (!(await pendingApply(recorded.idempotencyKey))) {
      return { status: "accepted", duplicate: true, result };
    }
    await applyCloudOutcome({
      runId: stored.runId,
      playerId: stored.playerId,
      receipt: stored,
      result
    });
    await completeSubmission(recorded.idempotencyKey);
    return { status: "accepted", duplicate: true, result };
  }

  return {
    /**
     * @param {{
     *   idempotencyKey: string,
     *   receipt: OfflineReceipt,
     *   deviceInstallationHash: string,
     *   contentPackHash: string,
     *   terminalAt: string,
     *   actionLog: unknown,
     *   playerId?: string
     * }} submission
     * @returns {Promise<OfflineSubmissionOutcome>}
     */
    async submit(submission) {
      if (!IDEMPOTENCY_PATTERN.test(String(submission.idempotencyKey))) {
        return {
          status: "invalid",
          duplicate: false,
          reason: "idempotency-key"
        };
      }
      const signature = verifyReceipt(submission.receipt);
      if (!signature.valid) {
        return { status: "invalid", duplicate: false, reason: signature.reason };
      }
      const stored = await loadReceipt(
        submission.receipt.binding.runId,
        submission.deviceInstallationHash
      );
      if (!stored) {
        return { status: "invalid", duplicate: false, reason: "unknown-run" };
      }
      // The server's own copy is the authority on the binding; the presented
      // receipt only has to agree with it. A receipt copied to another device
      // fails here even though its signature is perfectly valid.
      if (
        !receiptBindingMatches(submission.receipt, {
          runId: stored.runId,
          deviceInstallationHash: submission.deviceInstallationHash,
          seed: stored.seed,
          levelId: stored.levelId,
          labyrinthNumber: stored.labyrinthNumber,
          rulesetRevision: stored.rulesetRevision,
           contentPackHash: stored.contentPackHash,
           questId: stored.questId,
           learningDeckId: stored.learningDeckId,
          learningDeckRevision: stored.learningDeckRevision,
          initialQuestionOrdinal: stored.initialQuestionOrdinal,
          initialUsedQuestionIds: stored.initialUsedQuestionIds
        }) ||
        stored.deviceInstallationHash !== submission.deviceInstallationHash ||
        stored.contentPackHash !== submission.contentPackHash
      ) {
        return { status: "invalid", duplicate: false, reason: "binding" };
      }

      const terminalAt = new Date(submission.terminalAt);
      const at = now();
      // A client-declared terminal instant decides both windows, so it is
      // bounded on both sides first: it cannot be in the future, and it
      // cannot precede the moment the receipt was issued. Without this a
      // client could play past its play authority and then claim it
      // finished on day one.
      if (
        Number.isNaN(terminalAt.getTime()) ||
        terminalAt.getTime() > at.getTime() ||
        terminalAt.getTime() < Date.parse(stored.issuedAt)
      ) {
        return { status: "invalid", duplicate: false, reason: "terminal-time" };
      }
      // Both windows are read from the server's own row, never from the
      // copy the client presented. The signature covers those fields, but
      // the stored row is the thing the server actually promised.
      const authority = {
        binding: {
          playExpiresAt: stored.playExpiresAt,
          submissionExpiresAt: stored.submissionExpiresAt
        }
      };
      // Play authority bounds when the Run finished, not when it arrives. A
      // Run that ends on the last play day stays submittable through the
      // terminal grace, capped by the receipt's own submission window.
      // A Run that ends exactly at playExpiresAt is accepted (terminalAt equal
      // to the cap passes). offlinePlayAuthorityOpen closes at that same
      // instant, because it gates new play, not a Run that already ended.
      if (terminalAt.getTime() > Date.parse(stored.playExpiresAt)) {
        return { status: "expired", duplicate: false, reason: "play" };
      }
      if (
        !offlineSubmissionOpen(
          /** @type {OfflineReceipt} */ (authority),
          terminalAt,
          at
        )
      ) {
        return { status: "expired", duplicate: false, reason: "submission" };
      }
      // The ledger decides a resubmission, so ask it before spending the
      // replay rather than after. A receipt is a nine-day reusable primitive
      // and the replay is the expensive part of this route — measured at
      // 4,594 ms for a 207.7 KiB action log — so answering a duplicate from
      // one indexed read is the difference between a bounded cost and an
      // unbounded one an attacker controls the size of.
      const settled = await findRecordedSubmission(submission.idempotencyKey);
      if (settled && settled.runId === stored.runId) {
        if (!settled.accepted) {
          // A terminal rejection is durable. Never re-run the replay that
          // produced it, and never turn it into any other answer.
          return { status: "rejected", duplicate: true, reason: "replay" };
        }
        if (settled.applied && settled.result) {
          return {
            status: "accepted",
            duplicate: true,
            result:
              /** @type {ReturnType<typeof verifyOfflineRunReplay>} */ (
                settled.result
              )
          };
        }
        // Recorded but not finished: the cloud write still has to complete,
        // so fall through to the resume path below, which owns that.
      }

      // A rejection belongs to the Run, not to the key. The idempotency key is
      // client-chosen, so a retry under a fresh key must not buy another
      // replay of a Run the ledger already rejected.
      if (await findRejectedRun(stored.runId)) {
        return { status: "rejected", duplicate: true, reason: "replay" };
      }

      // The pack comes from the stored receipt alone. The action log is the
      // client's claim, so none of its Question ids may choose what loads.
      const pack = await contentPackFor(stored, submission.actionLog, terminalAt);
      if (!pack || pack.hash !== stored.contentPackHash) {
        return { status: "invalid", duplicate: false, reason: "content-pack" };
      }

      /** @type {ReturnType<typeof verifyOfflineRunReplay> & { journalEvents?: { questionId: string, topicId: string, learningObjectiveId: string, difficultyBand: string, outcome: "correct" | "wrong" | "hint" | "skip" }[] }} */
      let result;
      /** @type {{ questionId: string, topicId: string, learningObjectiveId: string, difficultyBand: string, outcome: "correct" | "wrong" | "hint" | "skip" }[]} */
      const journalEvents = [];
      const questionSequence = createOfflineQuestionSequence(
        stored,
        pack?.publishedQuestionRevisions ?? []
      );
      try {
        /**
         * @param {string} revisionId
         * @param {{ run: ReturnType<typeof import("../src/game/engine-gen1/game-session.js").createRun> } | undefined} [context]
         */
        const questionForRevision = (revisionId, context = undefined) => {
          const expected = context?.run
            ? questionSequence?.next(context.run)
            : null;
          if (questionSequence && !expected) {
            throw new ReplayInputError(
              "Replay Question sequence is exhausted or invalid."
            );
          }
          const expectedRevision = expected
            ? (expected.reviewedRevisionId ?? expected.id)
            : revisionId;
          if (questionSequence && expectedRevision !== revisionId) {
            throw new ReplayInputError(
              "Replay Question does not match the trusted Challenge sequence."
            );
          }
          const question = pack.questionForRevision(expectedRevision);
          if (!question) {
            throw new ReplayInputError(
              "Reviewed Question Revision is not in the receipt-bound content pack."
            );
          }
          return question;
        };
        result = verifyOfflineRunReplay(submission.actionLog, {
          seed: stored.seed,
          // The ruleset the receipt bound, not the Labyrinth's default. Without
          // it every regional Trail Twist action replays against Classic Rules,
          // no-ops, and terminally rejects a Run that was played legitimately.
          config: labyrinthConfigFor(
            stored.levelId,
            stored.labyrinthNumber,
            stored.rulesetRevision
          ),
          questionForRevision,
          onAction: (run, action) => {
            const question = run.challenge?.question;
            if (!question) {
              return;
            }
            const outcome =
              action.type === "answer-question"
                ? action.answerId === question.answerId
                  ? "correct"
                  : "wrong"
                : action.type === "skip-question"
                  ? "skip"
                  : action.type === "reveal-hint"
                    ? "hint"
                    : null;
            if (!outcome) {
              return;
            }
            journalEvents.push({
              questionId: question.id,
              topicId: question.topicId,
              learningObjectiveId: question.learningObjectiveId,
              difficultyBand: question.difficultyBand,
              outcome
            });
          }
        });
        result = { ...result, journalEvents };
      } catch (error) {
        if (error instanceof TrustedReplayContentError) {
          // Our content, not their submission. Leave the receipt live so the
          // player can submit again once the gap is published.
          throw error;
        }
        if (error instanceof ReplayInputError) {
          // Terminal rejection: recorded so a retry cannot re-run it, and no
          // cloud write is attempted, so cloud state is byte-identical to
          // what it was before this submission arrived.
          const rejection = await recordSubmission({
            idempotencyKey: submission.idempotencyKey,
            runId: stored.runId,
            accepted: false,
            outcome: "lost",
            score: 0,
            moves: 0,
            elapsedMs: 0
          });
          if (rejection.state === "duplicate" && rejection.recorded?.accepted) {
            // Another key recorded an accepted outcome for this Run first, and
            // the first outcome wins. Report it instead of this rejection.
            // Without its replay snapshot the outcome cannot be applied safely.
            if (!rejection.recorded.result) {
              return { status: "expired", duplicate: true, reason: "submission" };
            }
            return resumeRecorded(stored, rejection.recorded);
          }
          if (rejection.state === "no-live-receipt") {
            // The rejection could not be recorded, so claiming it was
            // durable would be a lie the retry path relies on.
            return { status: "expired", duplicate: false, reason: "submission" };
          }
          return {
            status: "rejected",
            duplicate: rejection.state === "duplicate",
            reason: "replay"
          };
        }
        throw error;
      }

      const compactResult = compactReplayResult(result, stored.questId);
      const cloudResult = {
        ...result,
        ...(compactResult.journalSummary
          ? { journalSummary: compactResult.journalSummary }
          : {})
      };

      // The ledger decides, not the caller.
      const { state, recorded } = await recordSubmission({
        idempotencyKey: submission.idempotencyKey,
        runId: stored.runId,
        accepted: true,
        outcome: result.status === "won" ? "won" : "lost",
        score: result.score,
        moves: result.moves,
        elapsedMs: result.elapsedMs,
        replayResult: compactResult
      });
      if (state === "no-live-receipt") {
        // Nothing was written, so reporting an acceptance would tell the
        // Explorer a result was verified that the server never took.
        return { status: "expired", duplicate: false, reason: "submission" };
      }
      // What cloud state holds, not what this request replayed. The idempotency
      // key is client-chosen, so a second, different action log can arrive under
      // a spent key; both replay cleanly and only the first was ever stored.
      const ledgerKey = recorded?.idempotencyKey ?? submission.idempotencyKey;
      // A recorded retry must apply the complete first replay result. The
      // coarse fields alone are not enough to reconstruct Journal or Quest
      // effects when a second request carries a different valid log.
      const ledgerResult = recorded?.result
        ? recorded.result
        : recorded
          ? {
              ...result,
              status: recorded.outcome,
              score: recorded.score,
              moves: recorded.moves,
              elapsedMs: recorded.elapsedMs
            }
          : cloudResult;

      if (state === "duplicate") {
        if (!recorded) {
          // The key belongs to another Run. The ledger deliberately exposes
          // no other Run's outcome, so this retry cannot be reported as
          // accepted.
          return { status: "expired", duplicate: true, reason: "submission" };
        }
        if (recorded.accepted === false) {
          // Replay rejections are durable terminal outcomes too. Never turn a
          // recorded rejection into a verified result on transport retry.
          return { status: "rejected", duplicate: true, reason: "replay" };
        }
        if (!recorded.result) {
          // An accepted ledger row without its complete replay snapshot cannot
          // safely finish a cloud retry: the current request may carry a
          // different valid log, and the coarse columns cannot rebuild the
          // Journal or Quest effects of the first one.
          return { status: "expired", duplicate: true, reason: "submission" };
        }
        return resumeRecorded(stored, recorded);
      }

      // Reached either on the first record, or on a retry whose first
      // attempt died between the ledger row and the cloud write. The
      // completion flag is what makes the second case finishable rather
      // than silently lost.
      await applyCloudOutcome({
        runId: stored.runId,
        playerId: stored.playerId,
        receipt: stored,
        result: ledgerResult
      });
      await completeSubmission(ledgerKey);
      return {
        status: "accepted",
        duplicate: false,
        result: ledgerResult
      };
    }
  };
}
