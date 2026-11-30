// First import on purpose: OpenTelemetry instrumentation (env-gated inside)
// must register before pg or any http client loads.
import "./telemetry-bootstrap.js";
import { clerkMiddleware, getAuth } from "@clerk/express";
import {
  CLERK_WEBHOOK_PATH,
  createClerkWebhookHandler
} from "./clerk-webhook-route.js";
import { dispatch } from "./dispatch.js";
import {
  TrustedReplayContentError,
  offlineReplayConfigFor
} from "./run-replay.js";
import { setRetryAfter } from "./http-retry.js";
import { createLazyStripe } from "./stripe-client.js";
import { createAdminHandler, isAdminPath } from "./admin-route.js";
import { createAdminStore } from "./admin-store.js";
import {
  createInternalHandler,
  isInternalPath
} from "./internal-route.js";
import {
  createWebhookInbox,
  createWebhookInboxStore
} from "./webhook-inbox.js";
import { processClassroomAuthorityEvent } from "./classroom-authority.js";
import { createClassroomAuthorityStore } from "./classroom-authority-store.js";
import { processClassroomAutoJoinEvent } from "./classroom-domain.js";
import { createClassroomDomainStore } from "./classroom-domain-store.js";
import { createClassroomProvider } from "./classroom-provider.js";
import {
  createClassroomHandler,
  isClassroomPath
} from "./classroom-route.js";
import { createClassroomStore } from "./classroom-store.js";
import { createClassExpeditionStore } from "./class-expedition-store.js";
import { createClassExpeditionBilling } from "./class-expedition-billing.js";
import { createClassExpeditionBillingStore } from "./class-expedition-billing-store.js";
import { createAuditStore } from "./audit-store.js";
import {
  createAuditRecorder,
  createRequestAuditor,
  SYSTEM_ACTORS
} from "./audit.js";
import { createAuditCheckpointService } from "./audit-checkpoint.js";
import { loadAuditCheckpointConfig } from "./audit-checkpoint-config.js";
import { exportUserSnapshot } from "./data-export.js";
import {
  createDataExportHandler,
  DATA_EXPORT_PATH
} from "./data-export-route.js";
import {
  ACCESS_SETTINGS_PATH,
  createAccessSettingsHandler
} from "./access-settings-route.js";
import { createAccessSettingsStore } from "./access-settings-store.js";
import { createQueryAdapter, getDatabasePool } from "./database.js";
import {
  DAILY_LEADERBOARD_PATH,
  DAILY_PATHS,
  createDailyHandler
} from "./daily-route.js";
import { createDailyStore } from "./daily-store.js";
import { createConstellationStore } from "./constellation-store.js";
import { createHealthHandler, isHealthPath } from "./health-route.js";
import { createLogger } from "./logger.js";
import {
  createRulesetGeneration2Gate,
  dailyVersion,
  loadRulesetGeneration2Config
} from "./ruleset-generation-2.js";
import { SUCCESSOR_ROWS } from "./successor-rows.js";
import { createGeneration2StartCheck } from "./generation-2-start-check.js";
import { createRequestLogger } from "./request-log.js";
import { createRequestRateLimiter } from "./rate-limit-request.js";
import { createRateLimitStore } from "./rate-limit.js";
import {
  createAddressHasher,
  reportAddressSalt,
  resolveAddressSalt,
  trustsProxyHeaders
} from "./request-identity.js";
import { createGuestDemoStore } from "./guest-demo-store.js";
import { createFunnelStore } from "./funnel-store.js";
import {
  describeLifetimeConfig,
  resolveCheckoutGate,
  resolveEnforcement
} from "./lifetime-config.js";
import { loadOfflineContinuityConfig } from "./offline-continuity-config.js";
import { deriveOfflineDeviceHash } from "./offline-device.js";
import {
  createOfflineReceiptHandler,
  createUnavailableOfflineReceiptHandler,
  OFFLINE_RECEIPT_PATHS
} from "./offline-receipt-route.js";
import {
  createOfflineSubmissionHandler,
  createUnavailableOfflineSubmissionHandler,
  OFFLINE_SUBMISSION_PATHS
} from "./offline-submission-route.js";
import { createOfflineSubmissionService } from "./offline-submission.js";
import { createOfflineSubmissionStore } from "./offline-submission-store.js";
import { createOfflineCloudOutcomeApplier } from "./offline-cloud-outcome.js";
import { createOfflineContentPack } from "./offline-content-pack.js";
import { getDifficultyBand } from "../src/questions/quest-levels.js";
import { createOfflineReceiptSigner } from "./offline-receipt.js";
import { createOfflineReceiptVerifier } from "./offline-receipt.js";
import { loadOfflineReceiptConfig } from "./offline-receipt-config.js";
import { createOfflineReceiptStore } from "./offline-receipt-store.js";
import {
  createLifetimeHandler,
  LIFETIME_PATHS
} from "./lifetime-route.js";
import { createLifetimeService } from "./lifetime-service.js";
import { createLifetimeStore } from "./lifetime-store.js";
import {
  createLearningJournalHandler,
  LEARNING_JOURNAL_PATH
} from "./learning-journal-route.js";
import { createLearningJournalStore } from "./learning-journal-store.js";
import {
  createEchoFossilHandler,
  ECHO_FOSSIL_PATH
} from "./echo-fossil-route.js";
import { createEchoFossilStore } from "./echo-fossil-store.js";
import { createPlayerApiHandler } from "./player-route.js";
import {
  createPermissionGuard,
  createRoleResolver,
  createRoleStore,
  publicAccess
} from "./rbac.js";
import { createPlayerStore } from "./player-store.js";
import {
  createQuestProgressHandler,
  QUEST_PROGRESS_PATHS
} from "./quest-progress-route.js";
import { createQuestProgressStore } from "./quest-progress-store.js";

import { createQuestionBankStore } from "./question-bank-store.js";
import {
  ACCESS_PATHS,
  createRunAccessHandler
} from "./run-access-route.js";
import { createRunAccessStore } from "./run-access-store.js";
import { recordProductEvent } from "./product-events.js";
import { createStripeLifetimeProvider } from "./stripe-lifetime.js";
import { createUserDeletionStore } from "./user-deletion-store.js";
import {
  createDailyContract,
  utcDateKey
} from "../src/game/daily-labyrinth.js";
import { URL } from "node:url";

const DATABASE_REVISION_PATTERN = /^database:(.+):v([1-9]\d*)$/;

/**
 * Pulls only database revision identities from the bounded replay log. The
 * content itself remains server-side; these pairs are just the keys needed to
 * load the exact reviewed cards before replay.
 *
 * @param {unknown} actionLog
 */
export function databaseQuestionRevisions(actionLog) {
  if (
    !actionLog ||
    typeof actionLog !== "object" ||
    !Array.isArray(/** @type {{ actions?: unknown }} */ (actionLog).actions)
  ) {
    return [];
  }
  const revisions = new Map();
  for (const action of /** @type {{ actions: unknown[] }} */ (actionLog).actions
    .slice(0, 4096)) {
    if (!action || typeof action !== "object") {
      continue;
    }
    const revisionId = /** @type {{ questionRevisionId?: unknown }} */ (action)
      .questionRevisionId;
    if (typeof revisionId !== "string" || revisionId.length > 256) {
      continue;
    }
    const match = DATABASE_REVISION_PATTERN.exec(revisionId);
    if (!match) {
      continue;
    }
    const version = Number(match[2]);
    // PostgreSQL `question_versions.version` is SMALLINT (1..32767).
    if (!Number.isSafeInteger(version) || version > 32_767) {
      continue;
    }
    const questionId = match[1];
    revisions.set(`${questionId}\u0000${version}`, { questionId, version });
  }
  return [...revisions.values()];
}

/**
 * B-120: the stored receipt bounds the replay pack to its Level and its
 * Labyrinth's difficulty band. The checked `terminalAt` bounds it in time: a
 * card published after issue but before the Run ended was served online and is
 * valid. The action log only selects, inside that bound, the exact
 * `database:<id>:v<n>` revisions it names. A published card the Run did not
 * play never overrides the bundled card in its slot, and a name outside the
 * bound loads nothing.
 *
 * @param {{
 *   publishedQuestionRevisionsForScope: (scope: {
 *     levelId: string,
 *     difficultyBand: string,
 *     publishedBefore: string,
 *     revisions: { questionId: string, version: number }[]
 *   }) => Promise<NonNullable<Parameters<typeof createOfflineContentPack>[1]>>
 * }} questionBankStore
 * @param {string} contentPackHash
 */
export function createReceiptQuestionPackLoader(
  questionBankStore,
  contentPackHash
) {
  return async (
    /** @type {{ levelId: string, labyrinthNumber: number, issuedAt: string }} */ receipt,
    /** @type {unknown} */ actionLog,
    /** @type {Date} */ terminalAt
  ) => {
    const scope = {
      levelId: receipt.levelId,
      difficultyBand: getDifficultyBand(receipt.labyrinthNumber).id
    };
    const revisions = databaseQuestionRevisions(actionLog);
    const named = new Set(
      revisions.map(
        ({ questionId, version }) => `database:${questionId}:v${version}`
      )
    );
    /** @type {NonNullable<Parameters<typeof createOfflineContentPack>[1]>} */
    let published = [];
    if (revisions.length > 0) {
      try {
        published = (
          await questionBankStore.publishedQuestionRevisionsForScope({
            ...scope,
            publishedBefore: terminalAt.toISOString(),
            revisions
          })
        ).filter(
          (record) =>
            "question" in record &&
            record.levelId === scope.levelId &&
            record.difficultyBand === scope.difficultyBand &&
            named.has(String(record.question.reviewedRevisionId))
        );
      } catch (error) {
        // An outage is retryable. It must never become a permanent rejection.
        throw new TrustedReplayContentError(
          "Database question revisions could not be loaded.",
          { cause: error }
        );
      }
    }
    return createOfflineContentPack(contentPackHash, published, scope);
  };
}

const PLAYER_PATHS = new Set([
  "/api/profile",
  "/api/leaderboard",
  "/api/scores",
  ...DAILY_PATHS,
  DATA_EXPORT_PATH,
  ACCESS_SETTINGS_PATH,
  LEARNING_JOURNAL_PATH,
  ECHO_FOSSIL_PATH,
  ...QUEST_PROGRESS_PATHS,
  ...ACCESS_PATHS,
  ...OFFLINE_RECEIPT_PATHS,
  ...OFFLINE_SUBMISSION_PATHS,
  ...LIFETIME_PATHS,
  CLERK_WEBHOOK_PATH
]);

/**
 * @param {import("node:http").ServerResponse} response
 * @param {number} status
 * @param {string} error
 */
function sendError(response, status, error) {
  response.statusCode = status;
  setRetryAfter(response, status);
  response.setHeader("content-type", "application/json; charset=utf-8");
  response.setHeader("cache-control", "no-store");
  response.end(JSON.stringify({ error }));
}

/** @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env */
export function createPlayerApi(env = process.env) {
  const billing = describeLifetimeConfig(env);
  if (billing.refusal) {
    console.error("[billing] Billing Mode refused", { reason: billing.refusal });
  }
  const connectionString = env.DATABASE_URL;
  const logger = createLogger(env);
  const logRequest = createRequestLogger({ logger });
  const rulesetGeneration2Config = loadRulesetGeneration2Config(env, { logger });
  const version =
    typeof env.VERCEL_GIT_COMMIT_SHA === "string" && env.VERCEL_GIT_COMMIT_SHA
      ? env.VERCEL_GIT_COMMIT_SHA.slice(0, 7)
      : "dev";
  const clerkConfigured = Boolean(
    env.CLERK_PUBLISHABLE_KEY && env.CLERK_SECRET_KEY
  );
  if (!connectionString) {
    const healthHandler = createHealthHandler({
      version,
      checkDatabase: null,
      stripeConfigured: billing.config !== null,
      clerkConfigured
    });
    /**
     * @param {import("node:http").IncomingMessage} request
     * @param {import("node:http").ServerResponse} response
     * @param {(() => void) | undefined} next
     */
    return function unavailablePlayerApi(request, response, next = undefined) {
      const pathname = new URL(request.url ?? "", "http://local").pathname;
      if (
        !PLAYER_PATHS.has(pathname) &&
        !isClassroomPath(pathname) &&
        !isAdminPath(pathname) &&
        !isInternalPath(pathname) &&
        !isHealthPath(pathname)
      ) {
        next?.();
        return;
      }
      logRequest(request, response);
      if (isHealthPath(pathname)) {
        void dispatch(healthHandler, request, response, next);
        return;
      }
      if (isAdminPath(pathname) || isInternalPath(pathname)) {
        // Without a database there is neither an authoritative role nor a
        // webhook inbox, so these deny rather than falling through to the SPA.
        sendError(response, 503, "These services are not configured.");
        return;
      }
      if (pathname === "/api/access/config" && request.method === "GET") {
        response.statusCode = 200;
        response.setHeader("content-type", "application/json; charset=utf-8");
        response.setHeader("cache-control", "no-store");
        const dailyDate = utcDateKey();
        response.end(
          JSON.stringify({
            enforcementEnabled: false,
            guestDemoEnforcementEnabled: false,
            rulesetGeneration: 1,
            dailyVersion: dailyVersion(dailyDate, rulesetGeneration2Config),
            dailyDate
          })
        );
        return;
      }
      if (pathname === "/api/access/visit" && request.method === "POST") {
        // No database holds the count, so the visit is dropped.
        response.statusCode = 204;
        response.setHeader("cache-control", "no-store");
        response.end();
        return;
      }
      if (
        pathname === "/api/access/guest-runs" &&
        request.method === "POST"
      ) {
        response.statusCode = 200;
        response.setHeader("content-type", "application/json; charset=utf-8");
        response.setHeader("cache-control", "no-store");
        response.end(
          JSON.stringify({
            allowed: true,
            duplicate: false,
            freeRunsRemaining: 0,
            state: "guest-demo",
            guestDemoEnforcementEnabled: false,
            metered: false
          })
        );
        return;
      }
      if (pathname === "/api/leaderboard" && request.method === "GET") {
        response.statusCode = 200;
        response.setHeader("content-type", "application/json; charset=utf-8");
        response.setHeader("cache-control", "no-store");
        response.end(
          JSON.stringify({
            verification: "casual-v1",
            entries: [],
            globalMaxScore: 0
          })
        );
        return;
      }
      if (
        pathname === DAILY_LEADERBOARD_PATH &&
        request.method === "GET"
      ) {
        const date = utcDateKey();
        const daily = createDailyContract(
          date,
          dailyVersion(date, rulesetGeneration2Config)
        );
        response.statusCode = 200;
        response.setHeader("content-type", "application/json; charset=utf-8");
        response.setHeader("cache-control", "no-store");
        response.end(
          JSON.stringify({
            date: daily.date,
            contractVersion: daily.version,
            verification: "verified-replay-v1",
            entries: []
          })
        );
        return;
      }
      sendError(
        response,
        503,
        "Player services are not configured. Guest play still works."
      );
    };
  }

  const pool = getDatabasePool(connectionString);
  const rateLimit = createRequestRateLimiter(env);
  const queryAdapter = createQueryAdapter(pool);
  const rulesetGeneration2 = {
    config: rulesetGeneration2Config,
    gate: createRulesetGeneration2Gate({
      config: rulesetGeneration2Config,
      startCheck: createGeneration2StartCheck({
        query: (sql) => queryAdapter.query(sql)
      })
    })
  };
  // The Accept gate of rulesetGeneration2 serves the score route. A stored offline receipt is not checked again (plan line 81).
  const revisionGate = {
    accept: rulesetGeneration2.gate.accept,
    successors: SUCCESSOR_ROWS
  };
  const createAuditCheckpoint = checkpointRunner(
    loadAuditCheckpointConfig(env),
    queryAdapter
  );
  const store = createPlayerStore(pool);
  const dailyStore = createDailyStore(pool);
  const constellationStore = createConstellationStore(pool);
  // An invalid Billing Mode yields a null mode; both stores then fall back to test.
  const storeMode = billing.mode ?? "test";
  const accessStore = createRunAccessStore(pool, { mode: storeMode });
  const guestDemoStore = createGuestDemoStore(pool);
  const funnelStore = createFunnelStore(pool);
  const lifetimeStore = createLifetimeStore(pool, { mode: storeMode });
  const learningJournalStore = createLearningJournalStore(pool);
  const echoFossilStore = createEchoFossilStore(pool);
  const accessSettingsStore = createAccessSettingsStore(queryAdapter);
  const questProgressStore = createQuestProgressStore(pool);
  const userDeletionStore = createUserDeletionStore(pool);
  const adminStore = createAdminStore(pool, { mode: storeMode });
  const questionBankStore = createQuestionBankStore(pool);
  reportAddressSalt(env);
  const addressSalt = resolveAddressSalt(env);
  const addressHashFor = createAddressHasher({
    salt: addressSalt,
    trustProxy: trustsProxyHeaders(env)
  });
  const auditRecorder = createAuditRecorder({ store: createAuditStore(pool) });
  const recordAudit = createRequestAuditor({
    recorder: auditRecorder,
    salt: addressSalt,
    trustProxy: trustsProxyHeaders(env)
  });
  const roleStore = createRoleStore(queryAdapter);
  const roleResolver = createRoleResolver({ store: roleStore });
  const lifetimeConfig = billing.config;
  // Asking for enforcement without a usable checkout is a misconfiguration,
  // and it used to resolve silently to "off" — a state operators read as an
  // intentional billing-disable. It is loud now, but not fatal: this factory
  // is constructed at module load in every `api/*.js` entry point, so a throw
  // here would cold-start-crash the Scoreboard and the Stripe webhook too.
  // `server.js` is the deployment where refusing to boot is right, and it
  // calls `resolveEnforcementEnabled` for exactly that.
  const enforcementDecision = resolveEnforcement(env);
  if (enforcementDecision.refusal) {
    console.error("[access] enforcement refused", {
      reason: enforcementDecision.refusal
    });
  }
  const inboxStore = createWebhookInboxStore(queryAdapter);
  const classroomAuthorityStore = createClassroomAuthorityStore(queryAdapter);
  const classroomDomainStore = createClassroomDomainStore(queryAdapter);
  const classroomStore = createClassroomStore(pool);
  const classExpeditionStore = createClassExpeditionStore(pool);
  const classroomProvider = createClassroomProvider(env);
  const healthHandler = createHealthHandler({
    version,
    checkDatabase: () => queryAdapter.query("SELECT 1"),
    stripeConfigured: lifetimeConfig !== null,
    clerkConfigured,
    countUnclassifiedPurchases:
      storeMode === "live"
        ? () => lifetimeStore.countUnclassifiedPurchases()
        : null
  });
  const getUserId = (
    /** @type {import("node:http").IncomingMessage} */ request
  ) => getAuth(
    /** @type {import("express").Request} */ (request)
  ).userId;
  const offlineReceiptConfig = loadOfflineReceiptConfig(env);
  const offlineContinuityConfig = loadOfflineContinuityConfig(env);
  const offlineReceiptStore = createOfflineReceiptStore(pool);
  const offlineSubmissionStore = createOfflineSubmissionStore(pool);
  const offlineCloudOutcomeApplier = createOfflineCloudOutcomeApplier({
    playerStore: store,
    questProgressStore,
    learningJournalStore
  });
  const offlineReceiptHandler =
    offlineReceiptConfig && offlineContinuityConfig
      ? createOfflineReceiptHandler({
          getUserId,
          rateLimit,
          getRunGrant: (userId, runId) => accessStore.getRunGrant(userId, runId),
          revisionGate,
          getQuestProgress: async (userId) =>
            (await questProgressStore.get(userId))?.progress ?? null,
          issueReceipt: (binding) =>
            offlineReceiptStore.issueReceipt(
              String(binding.playerId),
              binding
            ),
          readReceipt: (userId, runId, deviceHash) =>
            offlineReceiptStore.readReceipt(userId, runId, deviceHash),
          signer: createOfflineReceiptSigner({
            privateKey: offlineReceiptConfig.privateKey,
            keyId: offlineReceiptConfig.keyId
          }),
          deviceHashFor: (nonce) =>
            deriveOfflineDeviceHash(
              nonce,
              offlineContinuityConfig.deviceHashSecret
            ),
          contentPackHash: offlineContinuityConfig.contentPackHash,
          assetPackage: offlineContinuityConfig.assetPackage
        })
      : createUnavailableOfflineReceiptHandler();
  const loadQuestionPack = async (
    /** @type {unknown} */ actionLog,
    /** @type {string} */ contentPackHash,
    /** @type {{ throwOnDatabaseError: boolean, scope?: { levelId: string, difficultyBand: string } | null }} */ options
  ) => {
    /** @type {Awaited<ReturnType<typeof questionBankStore.publishedQuestionRevisions>>} */
    let publishedQuestionRevisions = [];
    const revisions = databaseQuestionRevisions(actionLog);
    if (revisions.length > 0) {
      try {
        publishedQuestionRevisions =
          await questionBankStore.publishedQuestionRevisions(revisions);
      } catch (error) {
        if (options.throwOnDatabaseError) {
          throw new TrustedReplayContentError(
            "Database question revisions could not be loaded.",
            { cause: error }
          );
        }
        // A database outage cannot make an unbound or guessed card
        // authoritative. The replay below will reject an exact DB
        // revision that could not be loaded, while bundled and Deck
        // content remains available.
      }
    }
    return createOfflineContentPack(
      contentPackHash,
      publishedQuestionRevisions,
      options.scope ?? null
    );
  };
  const offlineSubmissionHandler =
    offlineReceiptConfig && offlineContinuityConfig
      ? createOfflineSubmissionHandler({
          getUserId,
          rateLimit,
          submit: async (submission) => {
            const playerId =
              typeof submission.playerId === "string"
                ? submission.playerId
                : "";
            if (!playerId) {
              throw new Error("Offline submission account is missing.");
            }
            const verifier = createOfflineReceiptVerifier({
              keys: offlineReceiptConfig.keys
            });
            const service = createOfflineSubmissionService({
              verifyReceipt: (receipt) => verifier.verify(receipt),
              loadReceipt: (runId, deviceHash) =>
                offlineSubmissionStore.readReceipt(
                  playerId,
                  runId,
                  deviceHash
                ),
              labyrinthConfigFor: offlineReplayConfigFor,
              contentPackFor: createReceiptQuestionPackLoader(
                questionBankStore,
                offlineContinuityConfig.contentPackHash
              ),
              recordSubmission: (value) =>
                offlineSubmissionStore.recordSubmission(playerId, value),
              completeSubmission: async (key) => {
                await offlineSubmissionStore.completeSubmission(playerId, key);
              },
              pendingApply: (key) =>
                offlineSubmissionStore.pendingApply(playerId, key),
              findRejectedRun: (runId) =>
                offlineSubmissionStore.findRejectedRun(playerId, runId),
              findRecordedSubmission: (key) =>
                offlineSubmissionStore.findRecordedSubmission(playerId, key),
              applyCloudOutcome: offlineCloudOutcomeApplier
            });
            return service.submit(submission);
          }
        })
      : createUnavailableOfflineSubmissionHandler();
  const requirePermission = createPermissionGuard({
    resolver: roleResolver,
    getUserId
  });
  const accessFor = async (
    /** @type {import("node:http").IncomingMessage} */ request,
    /** @type {string} */ userId
  ) => publicAccess(await roleResolver.roleFor(request, userId));
  const handler = createPlayerApiHandler({
    store,
    getUserId,
    recordAudit,
    rateLimit,
    accessFor,
    enforcementEnabled: enforcementDecision.enabled,
    getRunGrant: (userId, runId) => accessStore.getRunGrant(userId, runId),
    questionPackFor: (actionLog, scope) =>
      loadQuestionPack(
        actionLog,
        offlineContinuityConfig?.contentPackHash ?? "score-replay",
        { throwOnDatabaseError: true, scope }
      ),
    revisionGate
  });
  const dailyHandler = createDailyHandler({
    store: dailyStore,
    getUserId,
    getProfile: (userId) => store.getProfile(userId),
    constellation: constellationStore,
    recordAudit,
    rateLimit,
    rulesetGeneration2
  });
  const learningJournalHandler = createLearningJournalHandler({
    store: learningJournalStore,
    getUserId,
    recordAudit
  });
  const echoFossilHandler = createEchoFossilHandler({
    store: echoFossilStore,
    getUserId,
    recordAudit
  });
  const dataExportHandler = createDataExportHandler({
    exportUser: (userId) => exportUserSnapshot(pool, userId),
    getUserId,
    rateLimit,
    recordAudit
  });
  const accessSettingsHandler = createAccessSettingsHandler({
    store: accessSettingsStore,
    getUserId,
    recordAudit
  });
  // Lazy on purpose: eleven of the twelve Vercel functions import this
  // module and only two routes ever reach Stripe, so a static import made
  // every cold start pay a measured 90.20 ms for an SDK it would not use.
  const getStripe = lifetimeConfig
    ? createLazyStripe(lifetimeConfig.secretKey)
    : null;
  const classExpeditionBillingStore =
    createClassExpeditionBillingStore(pool);
  const classExpeditionBilling =
    lifetimeConfig?.expedition && getStripe
      ? createClassExpeditionBilling({
          appOrigin: lifetimeConfig.appOrigin,
          basePriceId: lifetimeConfig.expedition.basePriceId,
          extensionPriceId: lifetimeConfig.expedition.extensionPriceId,
          getStripe,
          store: classExpeditionBillingStore
        })
      : null;
  const classroomHandler = createClassroomHandler({
    store: {
      ...classroomStore,
      ...classroomDomainStore,
      ...classExpeditionStore,
      capacityForTeacher: (userId, classroomId, expeditionId) =>
        classExpeditionBillingStore.capacityForTeacher(
          userId,
          classroomId,
          expeditionId
        )
    },
    provider: classroomProvider,
    billing: classExpeditionBilling,
    getUserId,
    recordAudit,
    rateLimit
  });
  // Hoisted so the webhook inbox can reach the same service instance the
  // route uses: the retry loop must take exactly the inline path's route.
  const lifetimeProvider = lifetimeConfig && billing.mode && getStripe
    ? createStripeLifetimeProvider({
        appOrigin: lifetimeConfig.appOrigin,
        mode: billing.mode,
        priceId: lifetimeConfig.priceId,
        getStripe,
        webhookSecret: lifetimeConfig.webhookSecret
      })
    : null;
  const lifetimeService =
    lifetimeConfig && billing.mode && lifetimeProvider
      ? createLifetimeService({
        config: lifetimeConfig,
        mode: billing.mode,
        provider: lifetimeProvider,
        recordEvent: recordProductEvent,
        store: lifetimeStore
      })
      : unavailableLifetimeService();
  const adminHandler = createAdminHandler({
    store: {
      ...adminStore,
      setRole: roleStore.setRole,
      funnelReport: (range) => funnelStore.report(range)
    },
    questionStore: questionBankStore,
    requirePermission,
    // The same builder the self-export serves, so both produce one schema.
    exportUser: (userId) => exportUserSnapshot(pool, userId),
    // The same rows `npm run webhooks:dead` prints, so the dashboard and the
    // CLI cannot disagree about what is dead.
    listDeadWebhooks: () => inboxStore.listDead(),
    refundPayment: lifetimeProvider
      ? (payment) => lifetimeProvider.issueRefund(payment)
      : undefined,
    recordAudit,
    mirrorRole: createClerkRoleMirror(env),
    clearUsername: (userId) => store.clearUsername(userId)
  });
  const inbox = createWebhookInbox({
    store: inboxStore,
    /**
     * Auditing lives here rather than in the routes so the retry loop produces
     * the same rows the inline path does. A delivery that only succeeds on its
     * fourth attempt must still leave the audit trail phase 1 requires.
     *
     * @param {string} provider
     * @param {{ eventType: string, payload: unknown }} event
     */
    async processEvent(provider, event) {
      if (provider === "stripe") {
        if (
          classExpeditionBilling &&
          (await classExpeditionBilling.ownsEvent(event.payload))
        ) {
          const expeditionResult = /** @type {Record<string, unknown>} */ (
            await classExpeditionBilling.processVerifiedEvent(event.payload)
          );
          await auditRecorder.recordAudit(
            { actorId: SYSTEM_ACTORS.stripe, actorRole: "system" },
            "classroom.expedition.webhook",
            {
              type: "class_expedition_license",
              id: expeditionResult?.purchaseId
                ? String(expeditionResult.purchaseId)
                : null
            },
            undefined,
            {
              eventType: event.eventType,
              outcome: expeditionResult?.outcome ?? null
            }
          );
          return;
        }
        const result = /** @type {Record<string, unknown>} */ (
          await lifetimeService.processVerifiedWebhook(event.payload)
        );
        await auditRecorder.recordAudit(
          { actorId: SYSTEM_ACTORS.stripe, actorRole: "system" },
          "lifetime.webhook",
          {
            type: "lifetime_purchase",
            id: result?.purchaseId ? String(result.purchaseId) : null
          },
          undefined,
          {
            eventType: event.eventType,
            outcome: result?.outcome ?? null,
            reason: result?.reason ?? null
          }
        );
        return;
      }
      const classroomOutcome = await processClassroomAuthorityEvent(
        classroomAuthorityStore,
        event
      );
      if (classroomOutcome) {
        if (classroomOutcome.applied) {
          await auditRecorder.recordAudit(
            { actorId: SYSTEM_ACTORS.clerk, actorRole: "system" },
            classroomOutcome.action,
            classroomOutcome.resource
          );
        }
        return;
      }
      const autoJoinOutcome = await processClassroomAutoJoinEvent(
        {
          store: classroomDomainStore,
          provider: classroomProvider
        },
        event
      );
      if (autoJoinOutcome) {
        if (autoJoinOutcome.applied) {
          await auditRecorder.recordAudit(
            { actorId: SYSTEM_ACTORS.clerk, actorRole: "system" },
            autoJoinOutcome.action,
            autoJoinOutcome.resource,
            undefined,
            autoJoinOutcome.metadata
          );
        }
        return;
      }
      if (event.eventType === "user.deleted") {
        const payload = /** @type {{ id?: unknown }} */ (event.payload ?? {});
        if (typeof payload.id !== "string" || !payload.id) {
          throw new Error("Clerk deletion event is invalid.");
        }
        await userDeletionStore.deleteUser(payload.id);
        await auditRecorder.recordAudit(
          { actorId: SYSTEM_ACTORS.clerk, actorRole: "system" },
          "user.delete",
          { type: "player_account", id: payload.id }
        );
      }
    }
  });
  // ADR 0014 names the cron endpoint as the schedule for the two prunes that
  // otherwise only ever run from a shell script nobody remembers to run.
  const rateLimitStore = createRateLimitStore(queryAdapter);
  const internalHandler = createInternalHandler({
    inbox,
    pruneRateLimits: () => rateLimitStore.prune(),
    pruneWebhookInbox: () => inboxStore.prune(),
    pruneOfflineRunContinuity: () => offlineSubmissionStore.prune(),
    createAuditCheckpoint,
    cronSecret: env.CRON_SECRET ?? ""
  });
  const lifetimeHandler = createLifetimeHandler({
    getUserId,
    recordAudit,
    rateLimit,
    inbox,
    checkoutOpen: resolveCheckoutGate(env),
    service: lifetimeService
  });
  const questProgressHandler = createQuestProgressHandler({
    store: questProgressStore,
    getUserId,
    recordAudit
  });
  const clerkWebhookHandler = createClerkWebhookHandler({
    deleteUser: (userId) => userDeletionStore.deleteUser(userId),
    signingSecret: env.CLERK_WEBHOOK_SIGNING_SECRET,
    recordAudit,
    inbox
  });
  const accessHandler = createRunAccessHandler({
    store: accessStore,
    guestStore: guestDemoStore,
    addressHashFor,
    getUserId,
    enforcementEnabled: enforcementDecision.enabled,
    funnelStore,
    guestDemoEnforcementEnabled: Boolean(addressSalt),
    rateLimit,
    recordEvent: recordProductEvent,
    recordAudit,
    rulesetGeneration2
  });

  if (!env.CLERK_PUBLISHABLE_KEY || !env.CLERK_SECRET_KEY) {
    const unavailableAuthHandler = createPlayerApiHandler({
      store,
      getUserId: () => null,
      rateLimit
    });
    const unavailableAccessHandler = createRunAccessHandler({
      store: accessStore,
      guestStore: guestDemoStore,
      addressHashFor,
      getUserId: () => null,
      enforcementEnabled: false,
      funnelStore,
      guestDemoEnforcementEnabled: Boolean(addressSalt),
      rateLimit,
      rulesetGeneration2
    });
    const unavailableLifetimeHandler = createLifetimeHandler({
      getUserId: () => null,
      recordAudit,
      rateLimit,
      inbox,
      // The same instance the configured branch uses. Building a second one
      // here previously meant this deployment ran pre-inbox Stripe handling
      // while its retry endpoint was live against the inbox.
      service: lifetimeService
    });
    const unavailableLearningJournalHandler = createLearningJournalHandler({
      store: learningJournalStore,
      getUserId: () => null
    });
    const unavailableEchoFossilHandler = createEchoFossilHandler({
      store: echoFossilStore,
      getUserId: () => null
    });
    const unavailableAccessSettingsHandler = createAccessSettingsHandler({
      store: accessSettingsStore,
      getUserId: () => null
    });
    const unavailableDailyHandler = createDailyHandler({
      store: dailyStore,
      getUserId: () => null,
      getProfile: (userId) => store.getProfile(userId),
      // The projection read needs no identity, so a deployment with a
      // database but no Clerk keys must still serve it rather than
      // reporting every Daily as still forming.
      constellation: constellationStore,
      rateLimit,
      rulesetGeneration2
    });
    const unavailableAdminHandler = createAdminHandler({
      store: roleStore,
      requirePermission: createPermissionGuard({
        resolver: roleResolver,
        getUserId: () => null
      })
    });
    const unavailableQuestProgressHandler = createQuestProgressHandler({
      store: questProgressStore,
      getUserId: () => null
    });
    const unavailableDataExportHandler = createDataExportHandler({
      exportUser: (userId) => exportUserSnapshot(pool, userId),
      getUserId: () => null,
      rateLimit,
      recordAudit
    });
    const unavailableClassroomHandler = createClassroomHandler({
      store: {
        ...classroomStore,
        ...classroomDomainStore,
        ...classExpeditionStore,
        capacityForTeacher: (userId, classroomId, expeditionId) =>
          classExpeditionBillingStore.capacityForTeacher(
            userId,
            classroomId,
            expeditionId
          )
      },
      provider: null,
      getUserId: () => null,
      rateLimit
    });
    /**
     * @param {import("node:http").IncomingMessage} request
     * @param {import("node:http").ServerResponse} response
     * @param {(() => void) | undefined} next
     */
    return (request, response, next) => {
      const pathname = new URL(request.url ?? "", "http://local").pathname;
      if (
        PLAYER_PATHS.has(pathname) ||
        isClassroomPath(pathname) ||
        isAdminPath(pathname) ||
        isInternalPath(pathname) ||
        isHealthPath(pathname)
      ) {
        logRequest(request, response);
      }
      if (isHealthPath(pathname)) {
        void dispatch(healthHandler, request, response, next);
        return;
      }
      if (pathname === CLERK_WEBHOOK_PATH) {
        void dispatch(clerkWebhookHandler, request, response, next);
        return;
      }
      if (isInternalPath(pathname)) {
        // Internal routes never needed Clerk, so they work here unchanged.
        void dispatch(internalHandler, request, response, next);
        return;
      }
      if (isAdminPath(pathname)) {
        // No Clerk means no admin identity, so every admin route is 401 rather
        // than silently unguarded.
        void dispatch(unavailableAdminHandler, request, response, next);
        return;
      }
      if (isClassroomPath(pathname)) {
        void dispatch(unavailableClassroomHandler, request, response, next);
        return;
      }
      if (ACCESS_PATHS.has(pathname)) {
        void dispatch(unavailableAccessHandler, request, response, next);
        return;
      }
      if (LIFETIME_PATHS.has(pathname)) {
        void dispatch(unavailableLifetimeHandler, request, response, next);
        return;
      }
      if (pathname === LEARNING_JOURNAL_PATH) {
        void dispatch(unavailableLearningJournalHandler, request, response, next);
        return;
      }
      if (pathname === ECHO_FOSSIL_PATH) {
        void dispatch(unavailableEchoFossilHandler, request, response, next);
        return;
      }
      if (pathname === DATA_EXPORT_PATH) {
        // No Clerk means no identity, so the export answers 401 rather than
        // falling through.
        void dispatch(unavailableDataExportHandler, request, response, next);
        return;
      }
      if (pathname === ACCESS_SETTINGS_PATH) {
        void dispatch(unavailableAccessSettingsHandler, request, response, next);
        return;
      }
      if (QUEST_PROGRESS_PATHS.has(pathname)) {
        void dispatch(unavailableQuestProgressHandler, request, response, next);
        return;
      }
      if (OFFLINE_RECEIPT_PATHS.has(pathname)) {
        void dispatch(offlineReceiptHandler, request, response, next);
        return;
      }
      if (OFFLINE_SUBMISSION_PATHS.has(pathname)) {
        void dispatch(offlineSubmissionHandler, request, response, next);
        return;
      }
      if (DAILY_PATHS.has(pathname)) {
        void dispatch(unavailableDailyHandler, request, response, next);
        return;
      }
      void dispatch(unavailableAuthHandler, request, response, next);
    };
  }

  const authenticate = clerkMiddleware({
    publishableKey: env.CLERK_PUBLISHABLE_KEY,
    secretKey: env.CLERK_SECRET_KEY
  });

  /**
   * @param {import("node:http").IncomingMessage} request
   * @param {import("node:http").ServerResponse} response
   * @param {(() => void) | undefined} next
   */
  return function playerApi(request, response, next = undefined) {
    const pathname = new URL(request.url ?? "", "http://local").pathname;
    if (
      !PLAYER_PATHS.has(pathname) &&
      !isClassroomPath(pathname) &&
      !isAdminPath(pathname) &&
      !isInternalPath(pathname) &&
      !isHealthPath(pathname)
    ) {
      next?.();
      return;
    }
    logRequest(request, response);
    if (isHealthPath(pathname)) {
      void dispatch(healthHandler, request, response, next);
      return;
    }
    if (isInternalPath(pathname)) {
      // Authenticated by shared secret, not Clerk: the caller is Vercel cron
      // and has no Explorer identity.
      void dispatch(internalHandler, request, response, next);
      return;
    }
    if (pathname === "/api/stripe-webhook") {
      void dispatch(lifetimeHandler, request, response, next);
      return;
    }
    if (pathname === CLERK_WEBHOOK_PATH) {
      void dispatch(clerkWebhookHandler, request, response, next);
      return;
    }
    if (
      pathname === "/api/leaderboard" ||
      pathname === DAILY_LEADERBOARD_PATH ||
      pathname === "/api/access/config" ||
      pathname === "/api/access/guest-runs" ||
      pathname === "/api/access/visit"
    ) {
      if (
        pathname === "/api/access/config" ||
        pathname === "/api/access/guest-runs" ||
        pathname === "/api/access/visit"
      ) {
        void dispatch(accessHandler, request, response, next);
        return;
      }
      if (pathname === DAILY_LEADERBOARD_PATH) {
        void dispatch(dailyHandler, request, response, next);
        return;
      }
      void dispatch(handler, request, response, next);
      return;
    }
    authenticate(
      /** @type {import("express").Request} */ (request),
      /** @type {import("express").Response} */ (response),
      (/** @type {unknown} */ error) => {
        if (error) {
          sendError(response, 401, "Sign in to continue.");
          return;
        }
        if (isAdminPath(pathname)) {
          void dispatch(adminHandler, request, response, next);
          return;
        }
        if (isClassroomPath(pathname)) {
          void dispatch(classroomHandler, request, response, next);
          return;
        }
        if (ACCESS_PATHS.has(pathname)) {
          void dispatch(accessHandler, request, response, next);
          return;
        }
        if (OFFLINE_RECEIPT_PATHS.has(pathname)) {
          void dispatch(offlineReceiptHandler, request, response, next);
          return;
        }
        if (OFFLINE_SUBMISSION_PATHS.has(pathname)) {
          void dispatch(offlineSubmissionHandler, request, response, next);
          return;
        }
        if (LIFETIME_PATHS.has(pathname)) {
          void dispatch(lifetimeHandler, request, response, next);
          return;
        }
        if (pathname === LEARNING_JOURNAL_PATH) {
          void dispatch(learningJournalHandler, request, response, next);
          return;
        }
        if (pathname === ECHO_FOSSIL_PATH) {
          void dispatch(echoFossilHandler, request, response, next);
          return;
        }
        if (pathname === DATA_EXPORT_PATH) {
          void dispatch(dataExportHandler, request, response, next);
          return;
        }
        if (pathname === ACCESS_SETTINGS_PATH) {
          void dispatch(accessSettingsHandler, request, response, next);
          return;
        }
        if (QUEST_PROGRESS_PATHS.has(pathname)) {
          void dispatch(questProgressHandler, request, response, next);
          return;
        }
        if (DAILY_PATHS.has(pathname)) {
          void dispatch(dailyHandler, request, response, next);
          return;
        }
        void dispatch(handler, request, response, next);
      }
    );
  };
}

/**
 * Keeps the AWS SDK out of ordinary player requests. It loads only when the
 * configured daily maintenance path actually needs the immutable sink.
 *
 * @param {ReturnType<typeof loadAuditCheckpointConfig>} config
 * @param {{
 *   query: (
 *     sql: string,
 *     values?: unknown[]
 *   ) => Promise<{ rows: Record<string, unknown>[] }>
 * }} database
 */
export function checkpointRunner(
  config,
  database,
  { loadSink = () => import("./audit-checkpoint-s3.js") } = {}
) {
  if (!config) {
    return null;
  }
  /** @type {Promise<ReturnType<typeof createAuditCheckpointService>> | null} */
  let service = null;
  return async () => {
    service ??= loadSink().then(
      ({ createConfiguredAuditCheckpointSink }) =>
        createAuditCheckpointService({
          query: database.query,
          sink: createConfiguredAuditCheckpointSink(config),
          signingKey: config.signingKey,
          retentionDays: config.retentionDays
        })
    );
    let loaded;
    try {
      loaded = await service;
    } catch (error) {
      service = null;
      throw error;
    }
    return loaded.create();
  };
}

/**
 * Mirrors the role into Clerk `publicMetadata` so the browser can gate UI
 * without an extra round trip. The database row stays authoritative — nothing
 * server-side ever reads this claim.
 *
 * @param {NodeJS.ProcessEnv | Record<string, string | undefined>} env
 */
function createClerkRoleMirror(env) {
  const secretKey = env.CLERK_SECRET_KEY;
  if (!secretKey) {
    return async () => {};
  }
  /**
   * @param {string} userId
   * @param {string} role
   */
  return async function mirrorRole(userId, role) {
    const response = await fetch(
      `https://api.clerk.com/v1/users/${encodeURIComponent(userId)}/metadata`,
      {
        method: "PATCH",
        headers: {
          authorization: `Bearer ${secretKey}`,
          "content-type": "application/json"
        },
        body: JSON.stringify({ public_metadata: { role } }),
        // The database write has already committed by this point; a slow Clerk
        // must not hold the admin's request open behind it.
        signal: AbortSignal.timeout(5000)
      }
    );
    if (!response.ok) {
      throw new Error(`Clerk metadata update failed with ${response.status}.`);
    }
  };
}

function unavailableLifetimeService() {
  const unavailable = async () => {
    throw new Error("Lifetime Membership is not configured.");
  };
  return {
    confirmCheckout: unavailable,
    createCheckout: unavailable,
    processWebhook: unavailable,
    processVerifiedWebhook: unavailable,
    verifyWebhook: () => {
      throw new Error("Lifetime Membership is not configured.");
    }
  };
}
