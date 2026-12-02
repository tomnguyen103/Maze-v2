import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { transitionLifetimeState } from "../../server/lifetime-state.js";
import { LIFETIME_AMOUNT } from "../../shared/lifetime-product.js";
import {
  ClassroomContextError,
  classroomIdFromRequest
} from "../../server/classroom-context.js";
import { setTenantContext } from "../../server/tenant-context.js";

describe("Lifetime billing/refunds, Financial Facts, and Classroom isolation invariants", () => {
  it("INV-20: transitionLifetimeState satisfies exhaustive monotonicity, absorbing refunded, and checkout non-revival across all finite states", () => {
    const states = ["none", "active", "disputed", "refunded"];
    const requested = /** @type {const} */ (["active", "disputed", "refunded"]);
    const sources = /** @type {const} */ (["checkout", "provider"]);
    const timestamps = [0, 10, 20];
    const precedence = { none: 0, active: 1, disputed: 2, refunded: 3 };

    for (const currentState of states) {
      for (const currentEventCreated of timestamps) {
        for (const requestedState of requested) {
          for (const source of sources) {
            for (const eventCreated of timestamps) {
              const out = transitionLifetimeState({
                currentEventCreated,
                currentState,
                eventCreated,
                requestedState,
                source
              });
              // Clock monotonicity
              expect(out.eventCreated).toBeGreaterThanOrEqual(currentEventCreated);
              // Stale timestamps never mutate state
              if (eventCreated < currentEventCreated) {
                expect(out.outcome).toBe("stale");
                expect(out.state).toBe(currentState);
              }
              // Absorbing refunded state
              if (currentState === "refunded") {
                expect(out.state).toBe("refunded");
              }
              // Checkout never revives disputed or refunded to active
              if (
                source === "checkout" &&
                requestedState === "active" &&
                (currentState === "disputed" || currentState === "refunded")
              ) {
                expect(out.state).toBe(currentState);
              }
              // Equal-timestamp transitions only move up in precedence
              if (eventCreated === currentEventCreated) {
                expect(
                  precedence[/** @type {keyof typeof precedence} */ (out.state)]
                ).toBeGreaterThanOrEqual(
                  precedence[/** @type {keyof typeof precedence} */ (currentState)]
                );
              }
            }
          }
        }
      }
    }
  });

  it("INV-21: Financial Facts partial_refunded_cents freezes at full refund and satisfies 0 <= partial_refunded_cents <= refunded_cents <= LIFETIME_AMOUNT", () => {
    /**
     * Exact finite-state model of `server/financial-facts.js` SQL updates.
     * @param {{ status: string, refundedCents: number, partialRefundedCents: number, refundedAt: boolean, eventCreated: number }} fact
     * @param {{ eventCreated: number, requestedState: "active" | "refunded" | "disputed" | null, refundedCents: number }} event
     */
    function stepFact(fact, event) {
      const currentState = fact.status === "paid" ? "active" : fact.status;
      const transition = event.requestedState
        ? transitionLifetimeState({
            currentEventCreated: fact.eventCreated,
            currentState,
            eventCreated: event.eventCreated,
            requestedState: event.requestedState,
            source: "provider"
          })
        : { eventCreated: fact.eventCreated, outcome: "ignored", state: currentState };
      const refundedCents = Math.max(fact.refundedCents, event.refundedCents);
      const fullyRefunded = refundedCents >= LIFETIME_AMOUNT && fact.status !== "refunded";
      if (!fullyRefunded && transition.outcome !== "processed" && refundedCents === fact.refundedCents) {
        return fact;
      }
      const nextStatus = fullyRefunded
        ? "refunded"
        : transition.state === "active"
          ? "paid"
          : transition.state;
      const nextCreated = Math.max(transition.eventCreated, fullyRefunded ? event.eventCreated : 0);
      const nextPartial = fact.refundedAt
        ? fact.partialRefundedCents
        : nextStatus === "refunded"
          ? fact.refundedCents
          : refundedCents;
      return {
        status: nextStatus,
        refundedCents,
        partialRefundedCents: nextPartial,
        refundedAt: nextStatus === "refunded" ? true : fact.refundedAt,
        eventCreated: nextCreated
      };
    }

    const sequences = [
      [
        { eventCreated: 10, requestedState: /** @type {null} */ (null), refundedCents: 200 },
        { eventCreated: 20, requestedState: /** @type {const} */ ("refunded"), refundedCents: LIFETIME_AMOUNT },
        { eventCreated: 30, requestedState: /** @type {const} */ ("active"), refundedCents: LIFETIME_AMOUNT }
      ],
      [
        { eventCreated: 10, requestedState: /** @type {const} */ ("disputed"), refundedCents: 150 },
        { eventCreated: 20, requestedState: /** @type {const} */ ("active"), refundedCents: 150 },
        { eventCreated: 30, requestedState: /** @type {const} */ ("refunded"), refundedCents: LIFETIME_AMOUNT }
      ]
    ];
    for (const seq of sequences) {
      let fact = {
        status: "paid",
        refundedCents: 0,
        partialRefundedCents: 0,
        refundedAt: false,
        eventCreated: 0
      };
      for (const ev of seq) {
        const prev = fact;
        fact = stepFact(fact, ev);
        expect(fact.refundedCents).toBeGreaterThanOrEqual(prev.refundedCents);
        expect(fact.partialRefundedCents).toBeGreaterThanOrEqual(0);
        expect(fact.partialRefundedCents).toBeLessThanOrEqual(fact.refundedCents);
        if (prev.refundedAt) {
          expect(fact.partialRefundedCents).toBe(prev.partialRefundedCents);
          expect(fact.status).toBe("refunded");
        }
      }
      expect(fact.status).toBe("refunded");
      expect(fact.partialRefundedCents).toBeLessThan(LIFETIME_AMOUNT);
    }
  });

  it("INV-22: Tenant context, Classroom request validation, Forced-RLS policies, and Global Scoreboard partition enforce Personal/Classroom isolation", async () => {
    // 1. Header validation refuses malformed or non-org classroom ids
    expect(classroomIdFromRequest({ headers: {} })).toBeNull();
    expect(classroomIdFromRequest({ headers: { "x-echo-maze-classroom-id": "org_valid123" } })).toBe("org_valid123");
    for (const bad of ["", "personal", "user_123", "../etc", ["org_a", "org_b"]]) {
      expect(() =>
        classroomIdFromRequest({ headers: { "x-echo-maze-classroom-id": bad } })
      ).toThrow(ClassroomContextError);
    }

    // 2. Tenant context rejects empty explorerId or empty-string classroomId
    const dummyClient = { query: async () => ({ rows: [] }) };
    await expect(
      setTenantContext(dummyClient, { explorerId: "", classroomId: null })
    ).rejects.toThrow("Tenant context is invalid.");
    await expect(
      setTenantContext(dummyClient, { explorerId: "user_1", classroomId: "" })
    ).rejects.toThrow("Tenant context is invalid.");

    // 3. Database forced-RLS & teacher aggregate invariants hold in migrations
    const m14 = readFileSync(resolve("db/migrations/0014_classroom_rls_foundation.sql"), "utf8");
    const m15 = readFileSync(resolve("db/migrations/0015_classroom_authority_and_writes.sql"), "utf8");
    const m16 = readFileSync(resolve("db/migrations/0016_classroom_teacher_progress.sql"), "utf8");
    const m21 = readFileSync(resolve("db/migrations/0021_class_expeditions.sql"), "utf8");
    for (const table of [
      "classrooms",
      "classroom_memberships",
      "cloud_quest_progress",
      "learning_journals"
    ]) {
      expect(m14).toContain(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`);
    }
    expect(m15).toContain("ALTER TABLE score_entries FORCE ROW LEVEL SECURITY");
    expect(m15).toContain("USING (classroom_id IS NULL)");
    expect(m16).toContain("AND membership.role = 'student'");
    expect(m16).toContain("AND teacher.role = 'teacher'");
    expect(m21).toContain("ALTER TABLE classroom_run_grants FORCE ROW LEVEL SECURITY");

    // 4. Global leaderboard query restricts to Personal Play (`classroom_id IS NULL`)
    const playerStoreSrc = readFileSync(resolve("server/player-store.js"), "utf8");
    expect(playerStoreSrc).toContain("AND classroom_id IS NULL");
  });
});
