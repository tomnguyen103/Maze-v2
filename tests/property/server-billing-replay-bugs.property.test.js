import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  forall,
  forallAsync,
  shrinkInt,
  shrinkRecord
} from "./_prng.js";
import {
  InputError,
  validateProfileInput
} from "../../server/player-validation.js";
import { resolveEnforcement } from "../../server/lifetime-config.js";
import { createLifetimeService } from "../../server/lifetime-service.js";
import { createLifetimeStore } from "../../server/lifetime-store.js";
import { LIFETIME_AMOUNT } from "../../shared/lifetime-product.js";
import { transitionFact } from "../../server/financial-facts.js";
import { createOfflineSubmissionService } from "../../server/offline-submission.js";
import {
  ReplayInputError,
  TrustedReplayContentError
} from "../../server/run-replay.js";
import {
  answerDeletedUser,
  DeletedUserError
} from "../../server/deleted-user-guard.js";
import { dispatch } from "../../server/dispatch.js";
import { createOfflineReceiptHandler } from "../../server/offline-receipt-route.js";
import {
  OfflineDeviceInputError,
  validateOfflineDeviceInstallationNonce
} from "../../server/offline-device.js";
import { createSecurityHeadersMiddleware } from "../../server/security-headers.js";
import { contributionCents } from "../../shared/unit-economics.js";
import { createPlayerStore } from "../../server/player-store.js";
import { CLASS_EXPEDITION_SUB_RESOURCES } from "../../api/profile.js";
import adminHandler from "../../api/admin.js";
import {
  NATIVE_CRASH_EXIT_CODE,
  runVitestGate
} from "../../scripts/run-vitest-gate.mjs";
import {
  OFFLINE_RECEIPT_ALGORITHM,
  OFFLINE_RECEIPT_SCHEMA,
  offlineReceiptWindows
} from "../../shared/offline-receipt.js";
import { createOfflineContentPack } from "../../server/offline-content-pack.js";
import { createQuestProgress } from "../../src/game/quest-progress.js";

/**
 * @param {{ method?: string, url?: string, body?: unknown, headers?: Record<string, string>, encrypted?: boolean }} [opts]
 */
function mockRequest(opts = {}) {
  const stream = new PassThrough();
  if (opts.body !== undefined) {
    stream.end(typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body));
  } else {
    stream.end();
  }
  return /** @type {import("node:http").IncomingMessage} */ (
    /** @type {unknown} */ (
      Object.assign(stream, {
        method: opts.method ?? "POST",
        url: opts.url ?? "/",
        headers: opts.headers ?? {},
        socket: {
          remoteAddress: "203.0.113.11",
          encrypted: opts.encrypted ?? false
        }
      })
    )
  );
}

function mockResponse() {
  /** @type {Record<string, string>} */
  const headers = {};
  let body = "";
  let settle = /** @type {() => void} */ (() => {});
  const done = new Promise((resolve) => {
    settle = () => resolve(undefined);
  });
  const response = /** @type {import("node:http").ServerResponse & { statusCode: number }} */ (
    /** @type {unknown} */ ({
      statusCode: 200,
      headersSent: false,
      writableEnded: false,
      setHeader(/** @type {string} */ k, /** @type {string} */ v) {
        headers[k.toLowerCase()] = String(v);
      },
      getHeader(/** @type {string} */ k) {
        return headers[k.toLowerCase()];
      },
      end(/** @type {string} */ chunk = "") {
        body += chunk;
        /** @type {any} */ (response).writableEnded = true;
        /** @type {any} */ (response).headersSent = true;
        settle();
      }
    })
  );
  return {
    response,
    headers,
    done,
    getBody: () => body
  };
}

describe("Server, Billing, Funnel, Security & Gate bug-fix properties", () => {
  it("6a54b06 (SG-17): username screening catches Cyrillic/Greek confusables while allowing benign substring names", () => {
    const benignNames = ["Draper", "Grape", "Nazir", "Administrator", "Kysia"];
    const confusableSwaps = [
      ["a", "а"],
      ["e", "е"],
      ["o", "о"],
      ["p", "р"],
      ["c", "с"],
      ["x", "х"],
      ["i", "і"]
    ];
    forall(
      (rng) => ({
        benign: rng.pick(benignNames),
        suffix: rng.string(0, 4, "0123456789"),
        useSwap: rng.bool(0.75),
        swap: rng.pick(confusableSwaps),
        badWord: rng.pick(["admin", "nazi", "kys", "staff", "faggot"])
      }),
      ({ benign, suffix, useSwap, swap, badWord }) => {
        const allowedCandidate = `${benign}${suffix}`;
        expect(
          validateProfileInput({
            username: allowedCandidate,
            explorerPalette: "teal",
            playgroundPalette: "daylight"
          }).username
        ).toBe(allowedCandidate);

        const spoofed = useSwap
          ? badWord.replaceAll(swap[0], swap[1])
          : badWord;
        // If spoofed has at least 3 chars, screened check must reject it (either pattern or screened term).
        expect(() =>
          validateProfileInput({
            username: spoofed,
            explorerPalette: "teal",
            playgroundPalette: "daylight"
          })
        ).toThrow(InputError);
      },
      { seed: "6a54b06-username-confusables", runs: 50, label: "username-screening" }
    );
  });

  it("6a54b06 (SG-06): resolveEnforcement never silently disables enforcement when requested with incomplete or closed live config", () => {
    forall(
      (rng) => ({
        mode: rng.pick(["test", "live"]),
        isProduction: rng.bool(0.5),
        publicCheckout: rng.pick(["true", "false", undefined]),
        hasLiveKey: rng.bool(0.5),
        hasSecret: rng.bool(0.5),
        hasPrice: rng.bool(0.5),
        hasOrigin: rng.bool(0.5)
      }),
      ({ mode, isProduction, publicCheckout, hasLiveKey, hasSecret, hasPrice, hasOrigin }) => {
        /** @type {Record<string, string | undefined>} */
        const env = {
          NODE_ENV: isProduction ? "production" : "development",
          RUN_ACCESS_ENFORCEMENT_ENABLED: "true",
          ECHO_MAZE_BILLING_MODE: mode,
          LIFETIME_PUBLIC_CHECKOUT_ENABLED: publicCheckout,
          STRIPE_SECRET_KEY: hasSecret
            ? hasLiveKey
              ? "sk_live_abc123"
              : "sk_test_abc123"
            : undefined,
          STRIPE_PRICE_ID: hasPrice ? "price_123" : undefined,
          STRIPE_WEBHOOK_SECRET: hasSecret ? "whsec_123" : undefined,
          ECHO_MAZE_APP_ORIGIN: hasOrigin ? "https://echomaze.example" : undefined
        };
        const decision = resolveEnforcement(env);
        const keyMatchesMode =
          hasSecret &&
          ((mode === "live" && hasLiveKey) || (mode === "test" && !hasLiveKey));
        const liveProdOk = mode !== "live" || isProduction;
        const configUsable = keyMatchesMode && hasPrice && hasOrigin && liveProdOk;
        const checkoutAllowed = mode === "test" || publicCheckout === "true";

        if (configUsable && checkoutAllowed) {
          expect(decision.enabled).toBe(true);
          expect(decision.refusal).toBeNull();
        } else {
          // Critical SG-06 invariant: never silently disable without refusal!
          expect(decision.enabled).toBe(false);
          expect(typeof decision.refusal).toBe("string");
          expect(decision.refusal?.length).toBeGreaterThan(10);
        }
      },
      { seed: "6a54b06-enforcement", runs: 48, label: "resolveEnforcement" }
    );
  });

  it("6a54b06 (SG-01): refunded Lifetime account cannot reserve a new Checkout", async () => {
    await forallAsync(
      (rng) => ({
        userId: `user_${rng.string(6, 10)}`,
        attemptCount: rng.int(1, 3)
      }),
      async ({ userId, attemptCount }) => {
        const createCheckout = vi.fn();
        const service = createLifetimeService({
          mode: "test",
          config: /** @type {any} */ ({
            mode: "test",
            priceId: "price_test",
            appOrigin: "https://echomaze.example",
            enforcementEnabled: true,
            canCreateCheckout: () => true
          }),
          store: /** @type {any} */ ({
            reservePurchase: async () => ({
              state: "membership-blocked",
              purchaseId: "pur_refunded_1"
            }),
            attachCheckout: vi.fn()
          }),
          provider: /** @type {any} */ ({ createCheckout })
        });
        for (let i = 0; i < attemptCount; i += 1) {
          const result = await service.createCheckout(userId);
          expect(result.state).toBe("membership_blocked");
          expect(result.checkoutUrl).toBeNull();
        }
        expect(createCheckout).not.toHaveBeenCalled();
      },
      { seed: "6a54b06-refunded-checkout", runs: 15, label: "refunded-no-checkout" }
    );

    // Exercise the real reservePurchase implementation in server/lifetime-store.js.
    /** @param {Record<string, unknown>} accessRow */
    const makeLifetimePool = (accessRow) => {
      let insertedPurchase = false;
      /** @param {string} sql */
      const runQuery = async (sql) => {
        if (/^(BEGIN|COMMIT|ROLLBACK|SET TRANSACTION)/i.test(sql.trim())) {
          return { rows: [] };
        }
        if (sql.includes("AS deleted")) {
          return { rows: [{ deleted: false }] };
        }
        if (sql.includes("FROM lifetime_purchases")) {
          return { rows: [] };
        }
        if (sql.includes("FROM player_access")) {
          return { rows: [accessRow] };
        }
        if (sql.includes("INSERT INTO lifetime_purchases")) {
          insertedPurchase = true;
          return {
            rows: [{ id: "pur_real_1", checkout_session_id: null, status: "pending" }]
          };
        }
        if (sql.includes("UPDATE lifetime_purchases")) {
          return { rows: [{ id: "pur_real_1" }] };
        }
        return { rows: [] };
      };
      return {
        wasInserted: () => insertedPurchase,
        pool: /** @type {any} */ ({
          query: runQuery,
          connect: async () => ({
            query: runQuery,
            release: () => {}
          })
        })
      };
    };

    const refundedDb = makeLifetimePool({
      membership_state: "refunded",
      membership_mode: "test",
      active_purchase_id: "pur_refunded_real"
    });
    const refundedCreateCheckout = vi.fn();
    const refundedService = createLifetimeService({
      mode: "test",
      config: /** @type {any} */ ({
        mode: "test",
        priceId: "price_test",
        appOrigin: "https://echomaze.example",
        enforcementEnabled: true,
        canCreateCheckout: () => true
      }),
      store: createLifetimeStore(refundedDb.pool, { mode: "test" }),
      provider: /** @type {any} */ ({ createCheckout: refundedCreateCheckout })
    });
    const refundedRes = await refundedService.createCheckout("user_refunded_real");
    expect(refundedRes.state).toBe("membership_blocked");
    expect(refundedRes.checkoutUrl).toBeNull();
    expect(refundedDb.wasInserted()).toBe(false);
    expect(refundedCreateCheckout).not.toHaveBeenCalled();

    // Control: an eligible account with no membership still reserves and creates Checkout.
    const eligibleDb = makeLifetimePool({
      membership_state: "none",
      membership_mode: null,
      active_purchase_id: null
    });
    const eligibleCreateCheckout = vi.fn(async () => ({
      sessionId: "cs_test_eligible_1",
      checkoutUrl: "https://checkout.stripe.com/pay/cs_test_eligible_1"
    }));
    const eligibleService = createLifetimeService({
      mode: "test",
      config: /** @type {any} */ ({
        mode: "test",
        priceId: "price_test",
        appOrigin: "https://echomaze.example",
        enforcementEnabled: true,
        canCreateCheckout: () => true
      }),
      store: createLifetimeStore(eligibleDb.pool, { mode: "test" }),
      provider: /** @type {any} */ ({ createCheckout: eligibleCreateCheckout })
    });
    const eligibleRes = await eligibleService.createCheckout("user_eligible_real");
    expect(eligibleDb.wasInserted()).toBe(true);
    expect(eligibleCreateCheckout).toHaveBeenCalledTimes(1);
    expect(eligibleRes.state).toBe("checkout_open");
    expect(eligibleRes.checkoutUrl).toBe("https://checkout.stripe.com/pay/cs_test_eligible_1");
  });

  it("6a54b06 (SG-02) & 4d6601d (Q-04/Q-34): offline submission short-circuits recorded rejections before replay and preserves receipt on TrustedReplayContentError", async () => {
    const contentPack = createOfflineContentPack("pack_hash_prop_1");
    const deviceNonce = "device_nonce_1234567890";
    const issuedAt = "2026-10-01T00:00:00.000Z";
    const windows = offlineReceiptWindows(issuedAt);
    const receipt = {
      schema: OFFLINE_RECEIPT_SCHEMA,
      algorithm: OFFLINE_RECEIPT_ALGORITHM,
      keyId: "key_prop_1",
      signature: "sig_prop_1",
      binding: {
        runId: "run_offline_prop_1234",
        playerId: "user_prop_1",
        deviceInstallationHash: "hash_prop_1",
        seed: "OFFLINE-PROP",
        levelId: /** @type {const} */ ("bright-start"),
        labyrinthNumber: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1",
        contentPackHash: contentPack.hash,
        questId: "quest_prop_12345",
        learningDeckId: "mixed",
        learningDeckRevision: "mixed-v1",
        initialQuestionOrdinal: 0,
        initialUsedQuestionIds: [],
        issuedAt,
        playExpiresAt: windows.playExpiresAt,
        submissionExpiresAt: windows.submissionExpiresAt
      }
    };

    await forallAsync(
      (rng) => ({
        mode: rng.pick(["recorded-rejection", "trusted-content-error", "replay-input-error"])
      }),
      async ({ mode }) => {
        const labyrinthConfigFor = vi.fn(() => {
          if (mode === "replay-input-error") {
            throw new ReplayInputError("Bad ruleset.");
          }
          if (mode === "trusted-content-error") {
            throw new TrustedReplayContentError("Missing local question.");
          }
          return /** @type {any} */ ({});
        });
        const recordSubmission = vi.fn(async () =>
          /** @type {const} */ ({ state: "recorded", recorded: null })
        );
        const service = createOfflineSubmissionService({
          verifyReceipt: () => ({ valid: true }),
          loadReceipt: async () => ({
            runId: receipt.binding.runId,
            playerId: "user_prop_1",
            deviceInstallationHash: "hash_prop_1",
            seed: receipt.binding.seed,
            levelId: receipt.binding.levelId,
            labyrinthNumber: receipt.binding.labyrinthNumber,
            atlasRegionId: receipt.binding.atlasRegionId,
            rulesetRevision: receipt.binding.rulesetRevision,
            contentPackHash: receipt.binding.contentPackHash,
            questId: receipt.binding.questId,
            learningDeckId: receipt.binding.learningDeckId,
            learningDeckRevision: receipt.binding.learningDeckRevision,
            issuedAt: receipt.binding.issuedAt,
            playExpiresAt: receipt.binding.playExpiresAt,
            submissionExpiresAt: receipt.binding.submissionExpiresAt
          }),
          labyrinthConfigFor,
          contentPackFor: async () => contentPack,
          recordSubmission,
          completeSubmission: async () => {},
          findRecordedSubmission: async () =>
            mode === "recorded-rejection"
              ? { runId: receipt.binding.runId, accepted: false, applied: false, result: null }
              : null,
          applyCloudOutcome: async () => {},
          now: () => new Date("2026-10-01T01:00:00.000Z")
        });

        const receiptInput = {
          schema: OFFLINE_RECEIPT_SCHEMA,
          algorithm: OFFLINE_RECEIPT_ALGORITHM,
          keyId: "key_prop_1",
          signature: "sig_prop_1",
          binding: {
            ...receipt.binding,
            initialQuestionOrdinal: 0,
            initialUsedQuestionIds: []
          }
        };
        const payload = {
          idempotencyKey: "idempotency-prop-key-alpha",
          receipt: /** @type {any} */ (receiptInput),
          deviceInstallationHash: "hash_prop_1",
          contentPackHash: contentPack.hash,
          terminalAt: "2026-10-01T00:05:00.000Z",
          actionLog: { version: 2, actions: [] },
          playerId: "user_prop_1"
        };

        if (mode === "recorded-rejection") {
          const res = await service.submit(payload);
          expect(res).toEqual({
            status: "rejected",
            duplicate: true,
            reason: "replay"
          });
          // SG-02: never touches labyrinthConfigFor or replay when ledger already recorded rejection.
          expect(labyrinthConfigFor).not.toHaveBeenCalled();
        } else if (mode === "trusted-content-error") {
          // Q-34: trusted content errors rethrow WITHOUT calling recordSubmission.
          await expect(service.submit(payload)).rejects.toThrow(
            TrustedReplayContentError
          );
          expect(recordSubmission).not.toHaveBeenCalled();
        } else {
          // Q-04: ReplayInputError records terminal rejection instead of throwing 500.
          const res = await service.submit(payload);
          expect(res.status).toBe("rejected");
          expect(recordSubmission).toHaveBeenCalledTimes(1);
        }
        expect(validateOfflineDeviceInstallationNonce(deviceNonce)).toBe(deviceNonce);
      },
      { seed: "6a54b06-offline-sub", runs: 18, label: "offline-submission-errors" }
    );
  });

  it("4d6601d: answerDeletedUser, dispatch, OfflineDeviceInputError, and api/profile sub-resources enforce uniform error classification", async () => {
    await forallAsync(
      (rng) => ({
        isDeletedError: rng.bool(0.5),
        hasNext: rng.bool(0.5),
        secretToken: `SECRET_${rng.string(6, 10)}`,
        badNonce: rng.pick(["short", "has space!", ""])
      }),
      async ({ isDeletedError, hasNext, secretToken, badNonce }) => {
        // OfflineDeviceInputError typed classification
        expect(() => validateOfflineDeviceInstallationNonce(badNonce)).toThrow(
          OfflineDeviceInputError
        );

        // answerDeletedUser
        const { response: delRes, headers: delHeaders, getBody: delBody } = mockResponse();
        const err = isDeletedError
          ? new DeletedUserError()
          : new Error(`SQL error ${secretToken}`);
        const handled = answerDeletedUser(err, delRes);
        expect(handled).toBe(isDeletedError);
        if (isDeletedError) {
          expect(delRes.statusCode).toBe(410);
          expect(delHeaders["cache-control"]).toBe("no-store");
          expect(delBody()).toContain("deleted");
        } else {
          expect(delRes.writableEnded).toBe(false);
        }

        // dispatch catches async rejections without leaking error message or query params
        const { response: dRes, headers: dHeaders, getBody: dBody } = mockResponse();
        const req = mockRequest({ url: `/api/player/runs?token=${secretToken}` });
        const nextSpy = vi.fn();
        await dispatch(
          async () => {
            throw new Error(`internal-sql-${secretToken}`);
          },
          req,
          dRes,
          hasNext ? nextSpy : undefined
        );
        if (hasNext) {
          expect(nextSpy).toHaveBeenCalledTimes(1);
        } else {
          expect(dRes.statusCode).toBe(503);
          expect(dHeaders["retry-after"]).toBeTruthy();
          expect(dBody()).not.toContain(secretToken);
        }
      },
      { seed: "4d6601d-guards", runs: 25, label: "deleted-user-and-dispatch" }
    );

    expect(CLASS_EXPEDITION_SUB_RESOURCES).toContain("constellation");
  });

  it("8fd5e15 & 4d6601d: offline receipt route requires valid non-classic rulesetRevision and returns 400 without leaking stack", async () => {
    await forallAsync(
      (rng) => ({
        revision: rng.pick([undefined, null, "classic-v1", "bogus-v9", "windways-v2"]),
        labyrinthNumber: rng.int(5, 8)
      }),
      async ({ revision, labyrinthNumber }) => {
        const progress = createQuestProgress("bright-start", labyrinthNumber, "quest_receipt_1234");
        /** @type {any} */
        let issuedReceipt = null;
        const handler = createOfflineReceiptHandler({
          getUserId: async () => "user_receipt_1",
          getRunGrant: async () => ({
            runId: "run_receipt_prop_1234",
            seed: "RCPT-1",
            levelId: "bright-start",
            labyrinthNumber
          }),
          issueReceipt: async (/** @type {any} */ rec) => {
            issuedReceipt = rec;
            return true;
          },
          readReceipt: async () => issuedReceipt,
          getQuestProgress: async () => progress,
          signer: /** @type {any} */ ({
            issue: () => ({
              schema: OFFLINE_RECEIPT_SCHEMA,
              algorithm: OFFLINE_RECEIPT_ALGORITHM,
              keyId: "key_1",
              signature: "sig_1"
            })
          }),
          deviceHashFor: () => "hash_prop_receipt",
          contentPackHash: "pack_hash_1234",
          assetPackage: { version: "v1", assets: [] }
        });

        const req = mockRequest({
          method: "POST",
          url: "/api/offline/receipt",
          body: {
            runId: "run_receipt_prop_1234",
            seed: "RCPT-1",
            levelId: "bright-start",
            labyrinthNumber,
            ...(revision !== undefined ? { rulesetRevision: revision } : {}),
            questId: "quest_receipt_1234",
            deviceInstallationNonce: "device_nonce_1234567890"
          }
        });
        const { response, done, getBody } = mockResponse();
        await handler(req, response, undefined);
        await done;

        if (revision === "windways-v2") {
          expect(response.statusCode).toBe(201);
        } else {
          expect(response.statusCode).toBe(400);
          expect(JSON.parse(getBody()).error).toMatch(/ruleset/i);
        }
      },
      { seed: "8fd5e15-receipt-route", runs: 15, label: "receipt-revision-gate" }
    );
  });

  it("d6ac8f0: security headers middleware emits HSTS and upgrade-insecure-requests ONLY on TLS production requests", () => {
    forall(
      (rng) => ({
        production: rng.bool(0.5),
        encrypted: rng.bool(0.5),
        forwardedProto: rng.pick(["", "http", "https", "HTTPS", "Https, http", "http, https"])
      }),
      ({ production, encrypted, forwardedProto }) => {
        const middleware = createSecurityHeadersMiddleware({
          NODE_ENV: production ? "production" : "development"
        });
        const req = mockRequest({
          method: "GET",
          encrypted,
          headers: forwardedProto ? { "x-forwarded-proto": forwardedProto } : {}
        });
        const { response, headers } = mockResponse();
        const next = vi.fn();
        middleware(req, response, next);
        expect(next).toHaveBeenCalledOnce();

        const firstProto = forwardedProto.split(",")[0].trim().toLowerCase();
        const isTls = encrypted || firstProto === "https";
        const expectStrict = production && isTls;

        expect(Boolean(headers["strict-transport-security"])).toBe(expectStrict);
        expect(headers["content-security-policy"]).toBeTruthy();
        expect(
          headers["content-security-policy"].includes("upgrade-insecure-requests")
        ).toBe(expectStrict);
      },
      { seed: "d6ac8f0-tls-headers", runs: 50, label: "tls-security-headers" }
    );
  });

  it("57f0bf0: contributionCents strictly requires non-negative integer acquisitionCents and subtracts it", () => {
    forall(
      {
        generate: (rng) => ({
          grossCents: rng.int(0, 5000),
          feeCents: rng.int(0, 500),
          refundLossCents: rng.int(0, 500),
          acquisitionCents: rng.int(0, 500),
          serviceCents: rng.int(0, 500),
          provisionCents: rng.int(0, 500),
          badAcq: rng.pick([-1, 1.5, NaN, undefined, null])
        }),
        shrink: (v) =>
          shrinkRecord(v, {
            acquisitionCents: (n) => shrinkInt(n, 0)
          })
      },
      ({ grossCents, feeCents, refundLossCents, acquisitionCents, serviceCents, provisionCents, badAcq }) => {
        const contrib = contributionCents({
          grossCents,
          feeCents,
          refundLossCents,
          acquisitionCents,
          serviceCents,
          provisionCents
        });
        expect(contrib).toBe(
          grossCents - feeCents - refundLossCents - acquisitionCents - serviceCents - provisionCents
        );

        expect(() =>
          contributionCents({
            grossCents,
            feeCents,
            refundLossCents,
            acquisitionCents: /** @type {number} */ (badAcq),
            serviceCents,
            provisionCents
          })
        ).toThrow(RangeError);
      },
      { seed: "57f0bf0-contribution", runs: 50, label: "contributionCents" }
    );
  });

  it("8d80552 & 17a982c & 57f0bf0: transitionFact enforces absorbing full refund, monotonic clock, and sticky first dispute day", async () => {
    await forallAsync(
      (rng) => {
        const initialStatus = rng.pick(["paid", "disputed", "refunded"]);
        const initialCents =
          initialStatus === "refunded"
            ? LIFETIME_AMOUNT
            : rng.int(0, LIFETIME_AMOUNT - 1);
        return {
          initialStatus,
          initialCents,
          currentClock: rng.int(100, 1000),
          eventClock: rng.int(1, 1200),
          eventRefundedCents: rng.pick([
            0,
            100,
            LIFETIME_AMOUNT - 1,
            LIFETIME_AMOUNT
          ]),
          requestedState: rng.pick(["active", "disputed", "refunded"])
        };
      },
      async ({
        initialStatus,
        initialCents,
        currentClock,
        eventClock,
        eventRefundedCents,
        requestedState
      }) => {
        /** @type {Array<{ sql: string, params: unknown[] }>} */
        const queries = [];
        const client = {
          async query(/** @type {string} */ sql, /** @type {unknown[]} */ params = []) {
            queries.push({ sql, params });
            if (sql.includes("FROM financial_facts")) {
              return {
                rows: [
                  {
                    status: initialStatus,
                    refunded_cents: initialCents,
                    provider_event_created: currentClock
                  }
                ]
              };
            }
            return { rows: [] };
          }
        };

        const outcome = await transitionFact(client, {
          paymentIntentId: "pi_prop_1",
          billingMode: "test",
          eventCreated: eventClock,
          requestedState: /** @type {"active" | "refunded" | "disputed"} */ (requestedState),
          refundedCents: eventRefundedCents
        });

        const maxCents = Math.max(initialCents, eventRefundedCents);
        const fullRefund = maxCents >= LIFETIME_AMOUNT;
        if (initialStatus === "refunded") {
          const update = queries.find((q) => q.sql.includes("UPDATE financial_facts"));
          if (requestedState !== "refunded" && eventRefundedCents <= initialCents) {
            expect(outcome).not.toBe("processed");
            expect(update).toBeUndefined();
          } else if (update) {
            expect(update.params[1]).toBe("refunded");
            expect(Number(update.params[2])).toBeGreaterThanOrEqual(initialCents);
          }
        } else if (fullRefund) {
          expect(outcome).toBe("processed");
          const update = queries.find((q) => q.sql.includes("UPDATE financial_facts"));
          expect(update?.params[1]).toBe("refunded");
          expect(update?.params[2]).toBe(maxCents);
          // Clock never moves backwards.
          expect(Number(update?.params[3])).toBeGreaterThanOrEqual(currentClock);
          // Sticky first dispute day (17a982c) + partial_refunded_cents freeze (57f0bf0).
          expect(update?.sql).toContain("COALESCE(disputed_at, NOW())");
          expect(update?.sql).toContain("WHEN refunded_at IS NOT NULL THEN partial_refunded_cents");
        }
      },
      { seed: "8d80552-transition-fact", runs: 50, label: "financial-facts-transitions" }
    );

    // Deterministic check: a newer `active` event with 0 refunded cents never leaves `refunded` or shrinks cents.
    const absorbingQueries = /** @type {Array<{ sql: string, params: unknown[] }>} */ ([]);
    const absorbingOutcome = await transitionFact(
      {
        async query(sql, params = []) {
          absorbingQueries.push({ sql, params });
          if (sql.includes("FROM financial_facts")) {
            return {
              rows: [
                {
                  status: "refunded",
                  refunded_cents: LIFETIME_AMOUNT,
                  provider_event_created: 500
                }
              ]
            };
          }
          return { rows: [] };
        }
      },
      {
        paymentIntentId: "pi_prop_absorbing",
        billingMode: "test",
        eventCreated: 600,
        requestedState: "active",
        refundedCents: 0
      }
    );
    expect(absorbingOutcome).toBe("ignored");
    expect(absorbingQueries.some((q) => q.sql.includes("UPDATE financial_facts"))).toBe(false);
  });

  it("daeb782: player-store leaderboard query qualifies best_runs.created_at", async () => {
    let capturedSql = "";
    const store = createPlayerStore(
      /** @type {any} */ ({
        query: async (/** @type {string} */ sql) => {
          capturedSql = sql;
          return { rows: [] };
        }
      })
    );
    await store.getLeaderboard({
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1"
    });
    expect(capturedSql).toContain("best_runs.created_at ASC");
    const outerSection = capturedSql.slice(capturedSql.indexOf("FROM best_runs"));
    expect(outerSection).not.toMatch(/(?<!\.)\bcreated_at ASC\b/);
  });

  it("da91f85 & a37dffa: runVitestGate retries ONLY native crashes without summary or worker loss, up to 3 attempts", async () => {
    await forallAsync(
      (rng) => ({
        crashCount: rng.int(0, 4),
        workerLoss: rng.bool(0.35),
        exitCode: rng.pick([NATIVE_CRASH_EXIT_CODE, 1, null]),
        signal: rng.pick([null, "SIGKILL"])
      }),
      async ({ crashCount, workerLoss, exitCode, signal }) => {
        let calls = 0;
        const retriesLogged = /** @type {string[]} */ ([]);
        const expected = { testFiles: 1, tests: 1, skipped: 0 };
        const fakeRun = async () => {
          calls += 1;
          if (calls <= crashCount) {
            return {
              code: signal ? null : exitCode,
              signal,
              output: workerLoss ? "Worker exited unexpectedly" : "",
              stderr: "",
              workerLossDetected: workerLoss,
              report: null
            };
          }
          return {
            code: 0,
            signal: null,
            output: "Test Files  1 passed (1)\nTests  1 passed (1)\n",
            stderr: "",
            workerLossDetected: false,
            report: {
              numTotalTests: 1,
              numPassedTests: 1,
              numFailedTests: 0,
              numPendingTests: 0,
              testResults: [
                {
                  name: "tests/a.test.js",
                  assertionResults: [{ fullName: "a", status: "passed" }]
                }
              ]
            }
          };
        };

        const shouldRetry =
          !signal && exitCode === NATIVE_CRASH_EXIT_CODE && !workerLoss;
        if (crashCount === 0 || (shouldRetry && crashCount <= 2)) {
          const gate = await runVitestGate({
            nodeVersion: "22.23.0",
            run: fakeRun,
            expected,
            logRetry: (m) => retriesLogged.push(m)
          });
          expect(gate.retries).toBe(crashCount);
          expect(retriesLogged).toHaveLength(crashCount);
        } else {
          await expect(
            runVitestGate({
              nodeVersion: "22.23.0",
              run: fakeRun,
              expected,
              logRetry: (m) => retriesLogged.push(m)
            })
          ).rejects.toThrow();
          if (!shouldRetry && crashCount > 0) {
            expect(calls).toBe(1);
          }
        }
      },
      { seed: "da91f85-vitest-gate", runs: 32, label: "vitest-gate-retry" }
    );

    // Fixed case: 4 consecutive native crashes without worker loss exhaust the 3-attempt limit.
    let persistentCalls = 0;
    const persistentLogs = /** @type {string[]} */ ([]);
    await expect(
      runVitestGate({
        nodeVersion: "22.23.0",
        run: async () => {
          persistentCalls += 1;
          return {
            code: NATIVE_CRASH_EXIT_CODE,
            signal: null,
            output: "",
            stderr: "",
            workerLossDetected: false,
            report: null
          };
        },
        expected: { testFiles: 1, tests: 1, skipped: 0 },
        logRetry: (m) => persistentLogs.push(m)
      })
    ).rejects.toThrow();
    expect(persistentCalls).toBe(3);
    expect(persistentLogs).toHaveLength(2);
  });

  it("0ae9f17: api/admin rejects path-traversal and malformed _adminPath values with 404", async () => {
    await forallAsync(
      (rng) => ({
        badPath: rng.pick([
          "../scores",
          "users/../../secret",
          "..\\admin",
          "/leading-slash",
          "bad?query=1",
          "a".repeat(125)
        ])
      }),
      async ({ badPath }) => {
        const req = mockRequest({
          method: "GET",
          url: `/api/admin?_adminPath=${encodeURIComponent(badPath)}`
        });
        const { response, done, getBody } = mockResponse();
        adminHandler(req, response);
        await done;
        expect(response.statusCode).toBe(404);
        expect(JSON.parse(getBody())).toEqual({ error: "Unknown admin route." });
      },
      { seed: "0ae9f17-admin-subpath", runs: 18, label: "admin-safeSubpath" }
    );
  });
});
