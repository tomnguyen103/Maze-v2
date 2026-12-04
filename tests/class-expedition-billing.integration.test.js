import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { createClassExpeditionBilling } from "../server/class-expedition-billing.js";
import { createClassExpeditionBillingStore } from "../server/class-expedition-billing-store.js";
import { createClassExpeditionStore } from "../server/class-expedition-store.js";
import { processClassroomAuthorityEvent } from "../server/classroom-authority.js";
import { createClassroomAuthorityStore } from "../server/classroom-authority-store.js";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import { withTenantContext } from "../server/tenant-context.js";

const databaseUrl = process.env.DATABASE_URL ?? "";
const adminDatabaseUrl = process.env.DATABASE_ADMIN_URL ?? "";
const runIntegration =
  process.env.RUN_DATABASE_INTEGRATION === "1" && Boolean(databaseUrl);

const MIXED_TRAIL_REVISION =
  "deck:mixed-trail:v1:d0647e88de6cbe1dea606b07e468ab92";
const BASE_PRICE = "price_test_expedition_base";
const EXTENSION_PRICE = "price_test_expedition_extension";
const MIGRATION_0039_BODY = readFileSync(
  new URL(
    "../db/migrations/0039_class_expedition_license_transitions.sql",
    import.meta.url
  ),
  "utf8"
)
  .replace(/^\s*BEGIN;\s*$/m, "")
  .replace(/^\s*COMMIT;\s*$/m, "");

/** @type {Pool | null} */
let pool = null;

/** @typedef {import("pg").PoolClient} Connection */

/**
 * Gives every store one connection inside an outer transaction. Each store
 * transaction becomes a savepoint, so the test commits nothing to Postgres.
 *
 * @param {Connection} connection
 */
function savepointPool(connection) {
  /** @param {string} sql @param {unknown[]} [values] */
  const query = (sql, values) => {
    if (sql === "BEGIN") return connection.query("SAVEPOINT store_tx");
    if (sql === "COMMIT") return connection.query("RELEASE SAVEPOINT store_tx");
    if (sql === "ROLLBACK") return connection.query("ROLLBACK TO SAVEPOINT store_tx");
    return connection.query(sql, values);
  };
  return { connect: async () => ({ query, release: () => undefined }), query };
}

/**
 * Runs an operation that is expected to raise a PostgreSQL error inside a
 * savepoint so the outer test transaction stays usable afterward.
 *
 * @template T
 * @param {Connection} connection
 * @param {() => Promise<T>} operation
 */
async function inErrorSavepoint(connection, operation) {
  await connection.query("SAVEPOINT expected_error_sp");
  try {
    const result = await operation();
    await connection.query("RELEASE SAVEPOINT expected_error_sp");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK TO SAVEPOINT expected_error_sp");
    await connection.query("RELEASE SAVEPOINT expected_error_sp");
    throw error;
  }
}

/**
 * @param {ReturnType<typeof savepointPool>} txPool
 * @param {string} teacherId
 * @param {string} classroomId
 * @param {string} purchaseId
 */
async function readLicenseRow(txPool, teacherId, classroomId, purchaseId) {
  const rows = await withTenantContext(
    txPool,
    { explorerId: teacherId, classroomId },
    async (database) => {
      const result = await database.query(
        "SELECT id, status FROM read_own_class_expedition_licenses()"
      );
      return result.rows;
    }
  );
  return rows.find((row) => String(row.id) === purchaseId) ?? null;
}

/**
 * @template T
 * @param {(ctx: {
 *   connection: Connection,
 *   txPool: ReturnType<typeof savepointPool>,
 *   billingStore: ReturnType<typeof createClassExpeditionBillingStore>,
 *   expeditionStore: ReturnType<typeof createClassExpeditionStore>,
 *   teacherId: string,
 *   classroomId: string,
 *   createExpedition: () => Promise<string>
 * }) => Promise<T>} run
 */
async function withRolledBackExpedition(run) {
  if (!pool) throw new Error("Database pool was not initialized.");
  const connection = await pool.connect();
  try {
    await connection.query("BEGIN");
    const appliedCheck = await connection.query(
      `SELECT EXISTS (
         SELECT 1 FROM pg_catalog.pg_proc
         WHERE oid = to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)')
           AND prosrc LIKE '%state_event_created = 0%'
           AND prosrc LIKE '%CASE p_status%'
       ) AS present`
    );
    if (appliedCheck.rows[0]?.present !== true) {
      await connection.query(MIGRATION_0039_BODY);
    }

    const txPool = savepointPool(connection);
    const authorityStore = createClassroomAuthorityStore(txPool);
    const expeditionStore = createClassExpeditionStore(txPool);
    const billingStore = createClassExpeditionBillingStore(txPool);

    const suffix = randomUUID().replaceAll("-", "");
    const classroomId = `org_exp_${suffix}`;
    const teacherId = `user_teacher_${suffix}`;
    const membershipId = `orgmem_teacher_${suffix}`;

    await processClassroomAuthorityEvent(authorityStore, {
      eventType: "organization.created",
      payload: { id: classroomId, name: "Expedition Test Class", occurredAt: 1000 }
    });
    await processClassroomAuthorityEvent(authorityStore, {
      eventType: "organizationMembership.created",
      payload: {
        id: membershipId,
        classroomId,
        userId: teacherId,
        role: "org:admin",
        occurredAt: 2000
      }
    });

    let expeditionCounter = 0;
    const createExpedition = async () => {
      expeditionCounter += 1;
      const expeditionId = `exped_${suffix}_${expeditionCounter}`;
      await expeditionStore.createExpedition(teacherId, classroomId, {
        expeditionId,
        atlasRegion: 1,
        levelId: "bright-start",
        learningDeckId: "mixed-trail",
        learningDeckRevision: MIXED_TRAIL_REVISION,
        completionDate: null
      });
      return expeditionId;
    };

    return await run({
      connection,
      txPool,
      billingStore,
      expeditionStore,
      teacherId,
      classroomId,
      createExpedition
    });
  } finally {
    await connection.query("ROLLBACK").catch(() => undefined);
    connection.release();
  }
}

describe.runIf(runIntegration)("Class Expedition billing SQL transitions (Postgres)", () => {
  beforeAll(() => {
    pool = new Pool({
      connectionString: normalizeDatabaseConnectionString(
        adminDatabaseUrl || databaseUrl
      ),
      max: 1
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("US-04.1 / US-04.2 / US-04.4 / US-06.1 releases pending base slot on failed checkout and allows retry", async () => {
    await withRolledBackExpedition(
      async ({ txPool, billingStore, teacherId, classroomId, createExpedition }) => {
        const expeditionId = await createExpedition();
        const firstPurchaseId = randomUUID();
        const secondPurchaseId = randomUUID();
        /** @type {Array<{ name: string }>} */
        const releaseFailures = [];

        const failingBilling = createClassExpeditionBilling({
          appOrigin: "https://echo-maze.test",
          basePriceId: BASE_PRICE,
          extensionPriceId: EXTENSION_PRICE,
          getStripe: async () => ({
            checkout: {
              sessions: {
                create: async () => {
                  throw new Error("Stripe timeout");
                }
              }
            }
          }),
          store: billingStore,
          createId: () => firstPurchaseId,
          onReleaseFailure: (details) => releaseFailures.push(details)
        });

        await expect(
          failingBilling.createLicenseCheckout({
            userId: teacherId,
            classroomId,
            expeditionId,
            kind: "base"
          })
        ).rejects.toThrow("Stripe timeout");

        expect(releaseFailures).toEqual([]);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, firstPurchaseId)
        ).toMatchObject({ status: "failed" });

        // Re-reserving a base license for the same expedition now succeeds.
        await expect(
          billingStore.reserveLicense(teacherId, {
            purchaseId: secondPurchaseId,
            expeditionId,
            classroomId,
            kind: "base",
            priceId: BASE_PRICE
          })
        ).resolves.toBe(true);

        // Genuine Stripe event (> 0) still supersedes the timestamp-0 failed row.
        await expect(
          billingStore.transitionLicense(firstPurchaseId, "expired", 1700000100)
        ).resolves.toBe(true);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, firstPurchaseId)
        ).toMatchObject({ status: "expired" });

        // Timestamp-0 failed release never overwrites an active paid row.
        await expect(
          billingStore.activateLicense({
            purchaseId: secondPurchaseId,
            checkoutSessionId: `cs_test_${randomUUID()}`,
            paymentIntentId: `pi_test_${randomUUID()}`,
            amount: 4900,
            currency: "usd",
            eventCreated: 1700000200
          })
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(secondPurchaseId, "failed", 0)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, secondPurchaseId)
        ).toMatchObject({ status: "paid" });
      }
    );
  });

  it("US-04.3 / US-06.3 rejects p_event_created <= 0 for non-failed statuses and negative timestamps for failed", async () => {
    await withRolledBackExpedition(
      async ({ connection, billingStore, teacherId, classroomId, createExpedition }) => {
        const expeditionId = await createExpedition();
        const purchaseId = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId,
          expeditionId,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });

        for (const status of /** @type {const} */ ([
          "paid",
          "refunded",
          "disputed",
          "expired"
        ])) {
          await expect(
            inErrorSavepoint(connection, () =>
              billingStore.transitionLicense(purchaseId, status, 0)
            )
          ).rejects.toThrow("Invalid Class Expedition License transition input.");
        }

        await expect(
          inErrorSavepoint(connection, () =>
            billingStore.transitionLicense(purchaseId, "failed", -1)
          )
        ).rejects.toThrow("Invalid Class Expedition License transition input.");
      }
    );
  });

  it("US-05.1 / US-05.2 / US-06.1 keeps license paid on partial refund and revokes on full refund", async () => {
    await withRolledBackExpedition(
      async ({ txPool, billingStore, teacherId, classroomId, createExpedition }) => {
        const expeditionId = await createExpedition();
        const purchaseId = randomUUID();
        const paymentIntentId = `pi_exp_${randomUUID()}`;

        await billingStore.reserveLicense(teacherId, {
          purchaseId,
          expeditionId,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await billingStore.activateLicense({
          purchaseId,
          checkoutSessionId: `cs_exp_${randomUUID()}`,
          paymentIntentId,
          amount: 4900,
          currency: "usd",
          eventCreated: 1700000400
        });

        let refundedAmount = 1500;
        let chargeRefunded = false;
        const service = createClassExpeditionBilling({
          appOrigin: "https://echo-maze.test",
          basePriceId: BASE_PRICE,
          extensionPriceId: EXTENSION_PRICE,
          getStripe: async () => ({
            paymentIntents: {
              retrieve: async () => ({
                id: paymentIntentId,
                livemode: false,
                amount_received: 4900,
                latest_charge: {
                  refunded: chargeRefunded,
                  amount_refunded: refundedAmount
                },
                metadata: {
                  purchase_kind: "class_expedition_license",
                  purchase_id: purchaseId
                }
              })
            }
          }),
          store: billingStore
        });

        const partialOutcome = await service.processVerifiedEvent({
          id: `evt_part_${randomUUID()}`,
          type: "refund.created",
          created: 1700000450,
          data: {
            object: { payment_intent: paymentIntentId, status: "succeeded" }
          }
        });
        expect(partialOutcome).toEqual({
          outcome: "ignored",
          reason: "partial_refund",
          purchaseId
        });
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, purchaseId)
        ).toMatchObject({ status: "paid" });
        expect(
          await billingStore.capacityForTeacher(teacherId, classroomId, expeditionId)
        ).toMatchObject({ baseStatus: "paid", seatsTotal: 30 });

        refundedAmount = 4900;
        chargeRefunded = false;
        const fullOutcome = await service.processVerifiedEvent({
          id: `evt_full_${randomUUID()}`,
          type: "refund.updated",
          created: 1700000500,
          data: {
            object: { payment_intent: paymentIntentId, status: "succeeded" }
          }
        });
        expect(fullOutcome).toEqual({
          outcome: "refunded",
          purchaseId
        });
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, purchaseId)
        ).toMatchObject({ status: "refunded" });
        expect(
          await billingStore.capacityForTeacher(teacherId, classroomId, expeditionId)
        ).toMatchObject({ baseStatus: "refunded" });
      }
    );
  });

  it("US-05.3 / US-05.4 / US-06.1 applies same-second progression and blocks regressions or resurrections", async () => {
    await withRolledBackExpedition(
      async ({ connection, txPool, billingStore, teacherId, classroomId, createExpedition }) => {
        // Case 1: paid -> refunded in the exact same Unix second; refunded stays terminal.
        const exp1 = await createExpedition();
        const p1 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p1,
          expeditionId: exp1,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await billingStore.activateLicense({
          purchaseId: p1,
          checkoutSessionId: `cs_1_${randomUUID()}`,
          paymentIntentId: `pi_1_${randomUUID()}`,
          amount: 4900,
          currency: "usd",
          eventCreated: 1700001000
        });

        await expect(
          billingStore.transitionLicense(p1, "refunded", 1700001000)
        ).resolves.toBe(true);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p1)
        ).toMatchObject({ status: "refunded" });

        // Never regress refunded -> paid or refunded -> disputed (same or newer second).
        await expect(
          billingStore.transitionLicense(p1, "paid", 1700001000)
        ).resolves.toBe(false);
        await expect(
          billingStore.transitionLicense(p1, "paid", 1700001001)
        ).resolves.toBe(false);
        await expect(
          billingStore.transitionLicense(p1, "disputed", 1700001001)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p1)
        ).toMatchObject({ status: "refunded" });

        // Case 2: same-second paid -> disputed succeeds; dispute-won requires strictly newer timestamp.
        const exp2 = await createExpedition();
        const p2 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p2,
          expeditionId: exp2,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await billingStore.activateLicense({
          purchaseId: p2,
          checkoutSessionId: `cs_2_${randomUUID()}`,
          paymentIntentId: `pi_2_${randomUUID()}`,
          amount: 4900,
          currency: "usd",
          eventCreated: 1700002000
        });

        await expect(
          billingStore.transitionLicense(p2, "disputed", 1700002000)
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(p2, "paid", 1700002000)
        ).resolves.toBe(false);
        await expect(
          billingStore.transitionLicense(p2, "paid", 1700002001)
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(p2, "expired", 1700002002)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p2)
        ).toMatchObject({ status: "paid" });

        // Case 3: expired never resurrects via paid or disputed.
        const exp3 = await createExpedition();
        const p3 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p3,
          expeditionId: exp3,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await expect(
          billingStore.transitionLicense(p3, "expired", 1700003000)
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(p3, "paid", 1700003001)
        ).resolves.toBe(false);
        await expect(
          billingStore.transitionLicense(p3, "disputed", 1700003001)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p3)
        ).toMatchObject({ status: "expired" });
        // Case 4: activate_class_expedition_license recovers a ('failed', 0) row
        // when a genuine Stripe checkout.session.completed webhook arrives (US-04.4).
        const exp4 = await createExpedition();
        const p4 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p4,
          expeditionId: exp4,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await expect(
          billingStore.transitionLicense(p4, "failed", 0)
        ).resolves.toBe(true);
        await expect(
          billingStore.activateLicense({
            purchaseId: p4,
            checkoutSessionId: "cs_test_recovered_0039",
            paymentIntentId: "pi_test_recovered_0039",
            amount: 2900,
            currency: "usd",
            eventCreated: 1700004000
          })
        ).resolves.toBe(true);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p4)
        ).toMatchObject({
          status: "paid"
        });

        // Case 4b: verified paid webhook recovers a ('failed', 0) base row even
        // when an unpaid replacement base reservation holds the slot.
        const exp4b = await createExpedition();
        const p4First = randomUUID();
        const p4Replacement = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p4First,
          expeditionId: exp4b,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await expect(
          billingStore.transitionLicense(p4First, "failed", 0)
        ).resolves.toBe(true);
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p4Replacement,
          expeditionId: exp4b,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await expect(
          billingStore.activateLicense({
            purchaseId: p4First,
            checkoutSessionId: "cs_test_recovered_competing",
            paymentIntentId: "pi_test_recovered_competing",
            amount: 2900,
            currency: "usd",
            eventCreated: 1700004100
          })
        ).resolves.toBe(true);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p4First)
        ).toMatchObject({ status: "paid" });
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p4Replacement)
        ).toMatchObject({ status: "failed" });

        // Case 5: late full-refund webhook (older clock than dispute) still
        // transitions to refunded and retains the larger clock (late-full-refund-fact-ordering).
        const exp5 = await createExpedition();
        const p5 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p5,
          expeditionId: exp5,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await billingStore.activateLicense({
          purchaseId: p5,
          checkoutSessionId: "cs_test_late_refund",
          paymentIntentId: "pi_test_late_refund",
          amount: 2900,
          currency: "usd",
          eventCreated: 1700005000
        });
        await expect(
          billingStore.transitionLicense(p5, "disputed", 1700005010)
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(p5, "refunded", 1700005005)
        ).resolves.toBe(true);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p5)
        ).toMatchObject({
          status: "refunded"
        });
        const lateRefundClock = await connection.query(
          "SELECT state_event_created FROM public.class_expedition_licenses WHERE id = $1",
          [p5]
        );
        expect(String(lateRefundClock.rows[0]?.state_event_created)).toBe(
          "1700005010"
        );
        // Later dispute-won cannot resurrect the refunded License.
        await expect(
          billingStore.transitionLicense(p5, "paid", 1700005020)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p5)
        ).toMatchObject({
          status: "refunded"
        });

        // Case 6: won dispute delivered before dispute-created advances clock
        // and blocks the older dispute-created event from overwriting paid.
        const exp6 = await createExpedition();
        const p6 = randomUUID();
        await billingStore.reserveLicense(teacherId, {
          purchaseId: p6,
          expeditionId: exp6,
          classroomId,
          kind: "base",
          priceId: BASE_PRICE
        });
        await billingStore.activateLicense({
          purchaseId: p6,
          checkoutSessionId: "cs_test_won_before_created",
          paymentIntentId: "pi_test_won_before_created",
          amount: 2900,
          currency: "usd",
          eventCreated: 1700006000
        });
        await expect(
          billingStore.transitionLicense(p6, "paid", 1700006020)
        ).resolves.toBe(true);
        await expect(
          billingStore.transitionLicense(p6, "disputed", 1700006010)
        ).resolves.toBe(false);
        expect(
          await readLicenseRow(txPool, teacherId, classroomId, p6)
        ).toMatchObject({ status: "paid" });
      }
    );
  }, 20_000);

  it("US-06.2 satisfies the migration-ledger check and keeps runtime EXECUTE grant intact", async () => {
    await withRolledBackExpedition(async ({ connection }) => {
      const check = await connection.query(
        `SELECT
           to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)') IS NOT NULL
             AND EXISTS (
               SELECT 1 FROM pg_catalog.pg_proc
               WHERE oid = to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)')
                 AND prosrc LIKE '%state_event_created = 0%'
                 AND prosrc LIKE '%GREATEST(state_event_created, p_event_created)%'
                 AND prosrc LIKE '%CASE p_status%'
             )
             AND EXISTS (
               SELECT 1 FROM pg_catalog.pg_proc
               WHERE oid = to_regprocedure('public.activate_class_expedition_license(uuid, text, text, integer, text, bigint)')
                 AND prosrc LIKE '%state_event_created = 0%'
             ) AS ledger_present,
           has_function_privilege(
             'echo_maze_runtime',
             to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)'),
             'EXECUTE'
           )
             AND has_function_privilege(
               'echo_maze_runtime',
               to_regprocedure('public.activate_class_expedition_license(uuid, text, text, integer, text, bigint)'),
               'EXECUTE'
             ) AS runtime_can_execute,
           NOT has_function_privilege(
             'public',
             to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)'),
             'EXECUTE'
           )
             AND NOT has_function_privilege(
               'public',
               to_regprocedure('public.activate_class_expedition_license(uuid, text, text, integer, text, bigint)'),
               'EXECUTE'
             ) AS public_revoked,
           (SELECT pg_get_userbyid(proowner)::text
            FROM pg_catalog.pg_proc
            WHERE oid = to_regprocedure('public.transition_class_expedition_license(uuid, text, bigint)'))
             AS fn_owner`
      );
      expect(check.rows[0]).toEqual({
        ledger_present: true,
        runtime_can_execute: true,
        public_revoked: true,
        fn_owner: "echo_maze_tenant_owner"
      });
    });
  });
});
