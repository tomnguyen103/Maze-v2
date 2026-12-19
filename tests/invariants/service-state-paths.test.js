import { createRateLimiter, RATE_LIMIT_BUDGETS } from "../../server/rate-limit.js";
import { createFakeStore } from "../helpers/rate-limit-fixture.js";
import { processClassroomAuthorityEvent } from "../../server/classroom-authority.js";
import { billing, stripeSession, fakeStore, fakeStripe } from "../helpers/expedition-license-fixture.js";
import { expect, it, vi } from "vitest";
import { createRunAccessStore } from "../../server/run-access-store.js";
import { createTransactionalPool } from "../helpers/access-store-fixture.js";
import { createLifetimeService } from "../../server/lifetime-service.js";
import { dependencies, SESSION_ID, USER_ID } from "../helpers/lifetime-service-fixture.js";
import { createHarness, call } from "../helpers/admin-route-fixture.js";
import { resolveAdminAccess } from "../../src/admin/admin-access.js";
import { apiError, play, USER } from "../helpers/class-expedition-play-fixture.js";
import { loadClassExpeditionSelection, loadPendingClassRunOutcome } from "../../src/classroom/class-expedition-selection.js";
import { createRun } from "../../src/game/engine-gen1/game-session.js";
import { createOfflineContinuityController } from "../../src/game/offline-continuity-controller.js";
import { createReceipt, createAssetPackage, createRunIdentity, createStorage } from "../helpers/offline-continuity-controller-fixture.js";
import { getDailyQuestion } from "../../src/game/daily-labyrinth.js";
import { verifyRunReplay, ReplayInputError } from "../../server/run-replay.js";
import {
  DAILY_REPLAY_CONFIG, DAILY_REPLAY_FIXTURE, DAILY_REPLAY_RESULT, dailyWinningLog
} from "../helpers/daily-replay-fixture.js";

it("checks every winning Daily replay prefix and post-terminal action", () => {
  const { actions } = dailyWinningLog();
  const options = {
    seed: DAILY_REPLAY_FIXTURE.seed, config: DAILY_REPLAY_CONFIG,
    /** @param {number} index */
    questionFor: index => getDailyQuestion(DAILY_REPLAY_FIXTURE, index)
  };
  expect(verifyRunReplay(dailyWinningLog(), options)).toEqual(DAILY_REPLAY_RESULT);
  for (let i = 0; i < actions.length; i++) {
    for (const log of [actions.slice(0, i), [...actions, actions[i]]]) {
      expect(() => verifyRunReplay({ version: 1, actions: log }, options), "length " + log.length + ", index " + i)
        .toThrow(ReplayInputError);
    }
  }
});

it.each([0, 1, 2, 3])("charges each distinct Run once after %i previous starts", async used => {
  for (let order = 0; order < 16; order++) {
    const access = { free_runs_used: used, membership_state: "none" };
    const { pool } = createTransactionalPool({ access });
    const store = createRunAccessStore(pool);
    const accepted = new Set();
    for (let step = 0; step < 4; step++) {
      const runId = "access_state_path_" + ((order >> step) & 1);
      const duplicate = accepted.has(runId);
      const allowed = duplicate || accepted.size + used < 3;
      const result = await store.authorizeRun("user_123", {
        runId, seed: "MOSS-WATCH-11", levelId: "trail-scout", labyrinthNumber: 4
      });
      if (allowed) accepted.add(runId);
      expect(result, order + "/" + step).toMatchObject({ allowed, duplicate, freeRunsRemaining: 3 - used - accepted.size });
      expect(access.free_runs_used).toBe(used + accepted.size);
    }
  }
});

it.each(["admin", "moderator", "player", null])("checks admin access, retry and export with mirror %s", async mirroredRole => {
  for (const role of /** @type {const} */ (["admin", "moderator", "player"])) {
    const loadProfile = vi.fn(async () => ({
      access: { role, permissions: role === "player" ? [] : ["audit:read"] }
    })).mockRejectedValueOnce(new Error("unavailable"));
    const claimed = mirroredRole === "moderator" || mirroredRole === "admin";
    const first = await resolveAdminAccess({ mirroredRole, loadProfile });
    expect(first).toMatchObject({ state: "denied", reason: claimed ? "unavailable" : "role" });
    const second = await resolveAdminAccess({ mirroredRole, loadProfile });
    expect(second.state).toBe(claimed && role !== "player" ? "allowed" : "denied");
    expect(loadProfile).toHaveBeenCalledTimes(claimed ? 2 : 0);
    const harness = createHarness({ actor: mirroredRole ? "user_admin" : null, role });
    const expected = !mirroredRole ? 401 : role === "admin" ? 200 : 403;
    for (const url of ["/api/admin/users/user_target/export", "/api/admin/webhooks/dead"]) {
      const response = await call(harness, { method: "GET", url });
      expect(response.statusCode, url + "/" + role).toBe(expected);
    }
    expect(harness.exported).toHaveLength(Number(expected === 200));
    expect(harness.deadListings).toHaveLength(Number(expected === 200));
  }
});

it.each([0, 403, 409, 503])("scopes Classroom grants and deferred outcomes after status %i", async status => {
  for (const number of [4, 5, 8, 9]) {
    const issue = vi.fn(async () => {
      if (status) throw apiError(status);
      return { grant: { runId: "class_run_p0001", status: "issued", duplicate: false } };
    });
    const { module, storage, onFailClose } = play({ issueClassRunGrant: issue });
    const assigned = number >= 5 && number <= 8;
    const granted = await module.authorize({ runId: "class_run_p0001", labyrinthNumber: number });
    expect(granted, String(number)).toBe(assigned && !status);
    expect(issue).toHaveBeenCalledTimes(Number(assigned));
    expect(onFailClose).toHaveBeenCalledTimes(Number(assigned && status === 403));
    if (number === 9 || assigned && status === 403) expect(loadClassExpeditionSelection(storage, USER)).toBeNull();
  }
  for (const won of [true, false]) {
    const send = vi.fn(async () => ({ recorded: true }));
    if (status) send.mockRejectedValueOnce(apiError(status));
    const { module, storage } = play({ recordClassRunOutcome: send });
    const outcome = await module.recordOutcome("class_run_p0001", 5, won);
    expect(outcome).toBe(status === 403 ? "removed" : status === 409 ? "rejected" : status ? "pending" : "recorded");
    if (outcome === "pending") {
      expect(loadPendingClassRunOutcome(storage, USER)?.outcome).toBe(won ? "escaped" : "defeated");
      await module.authorize({ runId: "class_run_p0002", labyrinthNumber: 5 });
      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    }
    expect(loadPendingClassRunOutcome(storage, USER)).toBeNull();
  }
});

const purchaseEvents = ["confirm", "paid", "dispute"];
it.each(purchaseEvents.flatMap(first => purchaseEvents.map(second => ({ first, second }))))(
  "Lifetime checkout > $first > $second > retry", async ({ first, second }) => {
    const deps = dependencies();
    const service = createLifetimeService(deps);
    expect(await service.createCheckout(USER_ID)).toMatchObject({ state: "checkout_open" });
    let paid = 0;
    let disputes = 0;
    for (const [index, event] of [first, second, second].entries()) {
      const step = `step ${index + 1} (${event})`;
      if (event === "confirm") {
        await service.confirmCheckout(USER_ID, SESSION_ID);
      } else {
        const dispute = event === "dispute";
        deps.provider.constructWebhookEvent.mockReturnValue({
          id: "evt_" + event, type: dispute ? "charge.dispute.created" : "checkout.session.completed",
          created: dispute ? 101 : 100, livemode: false,
          data: { object: dispute ? { payment_intent: "pi_echo" } : { id: SESSION_ID } }
        });
        await service.processWebhook(Buffer.from("{}"), "t=1,v1=signed");
      }
      if (event === "dispute") disputes++;
      else paid++;
      expect(deps.store.activatePurchase, step).toHaveBeenCalledTimes(paid);
      expect(deps.store.transitionEntitlement, step).toHaveBeenCalledTimes(disputes);
      expect(deps.provider.createCheckout, step).toHaveBeenCalledOnce();
    }
  }
);

it("isolates offline receipt, owner, package and expiry boundaries", async () => {
  const run = createRunIdentity(createRun("OFFLINE-MATRIX"));
  const receipt = createReceipt(run);
  for (const accountScope of ["user_offline_01", "user_offline_02", null]) {
    for (const offset of [-1, 0, 1]) for (const verified of [true, false]) for (const validPackage of [true, false]) {
      const storage = createStorage();
      const controller = createOfflineContinuityController({
        storage, accountScope, now: () => new Date(Date.parse(receipt.binding.playExpiresAt) + offset),
        receiptVerifier: { verify: async () => ({ valid: true }) }
      });
      const assetPackage = createAssetPackage();
      if (!validPackage) assetPackage.assets = [];
      const result = await controller.prepare({ run, receipt, verified, assetPackage });
      const ok = accountScope === receipt.binding.playerId && offset < 0 && verified && validPackage;
      expect(result.ok, JSON.stringify({ accountScope, offset, verified, validPackage })).toBe(ok);
      if (!ok) expect(storage.dump()).toEqual({});
      else expect((await controller.recover({ ...run, runId: "run_different_01" })).ok).toBe(false);
    }
  }
});

it("filters audit pages across valid, capped and rejected requests", async () => {
  for (const before of ["", "5", "-1"]) for (const limit of ["", "1", "101", "0"]) {
    const listAuditEvents = vi.fn(async () => [{ id: 4 }]);
    const harness = createHarness({ listAuditEvents });
    const url = "/api/admin/audit?before=" + before + "&limit=" + limit;
    const result = await call(harness, { method: "GET", url });
    if (before === "-1" || limit === "0") {
      expect(result.statusCode, url).toBe(400);
      expect(listAuditEvents).not.toHaveBeenCalled();
    } else {
      expect(result.statusCode, url).toBe(200);
      expect(listAuditEvents).toHaveBeenCalledWith({ beforeId: before ? 5 : null, limit: Math.min(Number(limit || 50), 100) });
      expect(result.body.nextBefore).toBe(limit === "1" ? 4 : null);
    }
  }
});

it("maps Classroom join, role changes and removal to the same membership", async () => {
  for (const role of ["org:admin", "org:member", "unknown"]) {
    const store = { upsertMembership: vi.fn(async () => true), deleteMembership: vi.fn(async () => true) };
    const payload = { id: "orgmem_student", classroomId: "org_classroom", userId: "user_student", role };
    for (const [index, action] of ["created", "updated", "deleted"].entries()) {
      const occurredAt = 100 + index;
      await processClassroomAuthorityEvent(store, {
        eventType: "organizationMembership." + action, payload: { ...payload, occurredAt }
      });
      if (role === "unknown" || action === "deleted") {
        expect(store.deleteMembership).toHaveBeenLastCalledWith({ id: payload.id, occurredAt });
      } else {
        expect(store.upsertMembership).toHaveBeenLastCalledWith({
          ...payload, occurredAt, role: role === "org:admin" ? "teacher" : "student"
        });
      }
    }
  }
});

const licenseEvents = ["checkout.session.completed", "checkout.session.expired", "refund.created"];
it.each(licenseEvents.flatMap(first => licenseEvents.map(second => ({ first, second }))))(
  "Class Expedition License > $first > $second", async ({ first, second }) => {
    const store = fakeStore();
    const service = billing(fakeStripe({ status: "complete" }), store);
    for (const [index, type] of [first, second].entries()) {
      const step = `step ${index + 1} (${type})`;
      const created = 1000 + index;
      await service.processVerifiedEvent({
        id: "evt_" + index, type, created,
        data: { object: type === "refund.created" ? { payment_intent: "pi_expedition_1", status: "succeeded" } : stripeSession() }
      });
      if (type === "checkout.session.completed") {
        expect(store.activateLicense, step).toHaveBeenLastCalledWith(expect.objectContaining({ eventCreated: created }));
      } else {
        expect(store.transitionLicense, step).toHaveBeenLastCalledWith(stripeSession().metadata.purchase_id,
          type === "refund.created" ? "refunded" : "expired", created);
      }
      expect(store.activateLicense.mock.calls.length + store.transitionLicense.mock.calls.length).toBe(index + 1);
    }
  }
);

it.each(["same", "other", "absent", "error"])("handles a %s device across worker retries", async (device) => {
  const run = createRunIdentity(createRun("DEVICE-MATRIX"));
  const receipt = createReceipt(run);
  const storage = createStorage();
  const setRunState = vi.fn().mockRejectedValueOnce(new Error("cache")).mockResolvedValue({ ok: true });
  const controller = createOfflineContinuityController({
    storage, accountScope: receipt.binding.playerId,
    now: () => new Date("2026-08-01T13:00:00Z"),
    receiptVerifier: { verify: async () => ({ valid: true }) },
    workerClient: { setRunState },
    getDeviceInstallationHash: () => {
      if (device === "error") throw new Error("storage");
      if (device === "absent") return null;
      return device === "same" ? receipt.binding.deviceInstallationHash : "other";
    }
  });
  const input = { run, receipt, verified: true, assetPackage: createAssetPackage() };
  const first = await controller.prepare(input);
  const retry = await controller.prepare(input);
  if (device === "same") {
    expect(first).toMatchObject({ ok: false, reason: "worker", worker: { ok: false } });
    expect(retry).toMatchObject({ ok: true, durable: true, reused: true, worker: { ok: true } });
    expect(setRunState).toHaveBeenCalledTimes(2);
  } else {
    expect([first.ok, retry.ok]).toEqual([false, false]);
    expect(storage.dump()).toEqual({});
    expect(setRunState).not.toHaveBeenCalled();
  }
});

it("isolates the Classroom Question Budget at the window boundary", async () => {
  const budget = "question.fetch";
  const { limit, windowMs } = RATE_LIMIT_BUDGETS[budget];
  for (const userId of [null, "one"]) {
    for (const viewer of [null, "one", "two"]) for (const addressHash of ["school", "home"]) {
      let now = windowMs - 1;
      const limiter = createRateLimiter({ store: createFakeStore(), now: () => now });
      for (let count = 1; count <= limit; count++) {
        const result = await limiter.consume(budget, { userId, addressHash: "school" });
        expect(result.remaining).toBe(limit - count);
        expect(result.allowed).toBe(true);
      }
      const caller = { userId: viewer, addressHash };
      const same = viewer === userId && (viewer !== null || addressHash === "school");
      expect((await limiter.consume(budget, caller)).allowed, JSON.stringify({ userId, caller })).toBe(!same);
      now = windowMs;
      expect(await limiter.consume(budget, caller)).toMatchObject({ allowed: true, remaining: limit - 1 });
    }
  }
});
