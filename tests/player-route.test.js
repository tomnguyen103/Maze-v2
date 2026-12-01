import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { createOfflineContentPack } from "../server/offline-content-pack.js";
import { createPlayerApiHandler } from "../server/player-route.js";
import { offlineReplayConfigFor, verifyOfflineRunReplay } from "../server/run-replay.js";
import { GOLDEN_QUESTION } from "../scripts/generate-golden-run-logs.mjs";
import { recordGen2Golden } from "../scripts/generate-gen2-golden.mjs";
import { describe, expect, it, vi } from "vitest";

const golden = JSON.parse(
  readFileSync(
    new URL("./fixtures/golden-run-logs/echo-hush-v1-1.json", import.meta.url),
    "utf8"
  )
);
const GOLDEN_REPLAY_SCORE = verifyOfflineRunReplay(golden.log, {
  seed: golden.seed,
  config: offlineReplayConfigFor(
    golden.levelId,
    golden.labyrinthNumber,
    golden.revision
  ),
  questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
}).score;

/** @param {unknown} _actionLog @param {{ levelId: string, difficultyBand: string }} scope */
const goldenQuestionPack = async (_actionLog, scope) =>
  createOfflineContentPack("score-replay", [GOLDEN_QUESTION], scope);

const REPLAY_SCORE_BODY = {
  idempotencyKey: "run_01J1MOSSWATCH",
  runId: "access_01J1MOSSWATCH",
  levelId: golden.levelId,
  labyrinthNumber: golden.labyrinthNumber,
  seed: golden.seed,
  atlasRegionId: golden.atlasRegionId,
  rulesetRevision: golden.revision,
  actionLog: golden.log,
  score: 999999
};

const PROFILE = {
  username: "Moss Runner",
  explorerPalette: "sunset",
  playgroundPalette: "twilight"
};

function createStore() {
  return {
    profiles: new Map(),
    /** @type {Record<string, unknown> | null} */
    submittedRun: null,
    /** @type {Record<string, string> | null} */
    requestedPartition: null,
    /** @param {string} userId */
    async getProfile(userId) {
      return this.profiles.get(userId) ?? null;
    },
    /**
     * @param {string} userId
     * @param {Record<string, unknown>} profile
     */
    async saveProfile(userId, profile) {
      const saved = { ...profile, userId };
      this.profiles.set(userId, saved);
      return saved;
    },
    /** @param {Record<string, string>} partition */
    async getLeaderboard(partition) {
      this.requestedPartition = partition;
      return {
        entries: [
          {
            rank: 1,
            username: "Bright Fox",
            score: 1200,
            labyrinthNumber: 5,
            moves: 77,
            elapsedMs: 88000
          }
        ],
        globalMaxScore: 1200
      };
    },
    /**
     * @param {string} userId
     * @param {Record<string, unknown>} run
     * @param {string | null} [classroomId]
     */
    async submitScore(userId, run, classroomId = null) {
      this.submittedRun = { ...run, userId, classroomId };
      return {
        entry: { username: "Moss Runner", ...run },
        duplicate: false
      };
    }
  };
}

/**
 * @param {(
 *   request: import("node:http").IncomingMessage,
 *   response: import("node:http").ServerResponse,
 *   next?: () => void
 * ) => void | Promise<void>} handler
 * @param {(origin: string) => Promise<void>} callback
 */
async function withServer(handler, callback) {
  const server = createServer((request, response) => handler(request, response));
  await new Promise((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve(undefined))
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Test server did not start.");
  }

  try {
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve(undefined)))
    );
  }
}

describe("player API", () => {
  it("keeps the leaderboard public without exposing identity ids", async () => {
    const store = createStore();
    const handler = createPlayerApiHandler({
      store,
      getUserId: () => null
    });

    await withServer(handler, async (origin) => {
      const response = await fetch(
        `${origin}/api/leaderboard?region=capable&rules=echo-bridges-v1`
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.globalMaxScore).toBe(1200);
      expect(body.verification).toBe("casual-v1");
      expect(body.partition).toEqual({
        atlasRegionId: "capable",
        rulesetRevision: "echo-bridges-v1"
      });
      expect(store.requestedPartition).toEqual({
        atlasRegionId: "capable",
        rulesetRevision: "echo-bridges-v1"
      });
      expect(body.entries[0]).not.toHaveProperty("userId");
    });
  });

  it("requires authentication for profile access", async () => {
    const handler = createPlayerApiHandler({
      store: createStore(),
      getUserId: () => null
    });

    await withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/api/profile`);
      expect(response.status).toBe(401);
    });
  });

  it("does not log raw player-service error details", async () => {
    const store = createStore();
    store.getLeaderboard = async () => {
      const error = new Error(
        "postgres://child-name:secret@private-host/database"
      );
      error.name = "secret-database-error";
      throw error;
    };
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const handler = createPlayerApiHandler({
      store,
      getUserId: () => null
    });

    try {
      await withServer(handler, async (origin) => {
        const response = await fetch(
          `${origin}/api/leaderboard?region=foundation&rules=classic-v1`
        );

        expect(response.status).toBe(500);
        expect(errorLog).toHaveBeenCalledWith(
          "[players] API request failed",
          { name: "Error" }
        );
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
          "child-name"
        );
        expect(JSON.stringify(errorLog.mock.calls)).not.toContain(
          "secret"
        );
      });
    } finally {
      errorLog.mockRestore();
    }
  });

  it("creates and reads the authenticated player's profile", async () => {
    const store = createStore();
    const handler = createPlayerApiHandler({
      store,
      getUserId: (request) => {
        const header = request.headers["x-test-user"];
        return typeof header === "string" ? header : null;
      }
    });

    await withServer(handler, async (origin) => {
      const saved = await fetch(`${origin}/api/profile`, {
        method: "PUT",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(PROFILE)
      });
      expect(saved.status).toBe(200);
      expect(await saved.json()).toMatchObject({ profile: PROFILE });

      const read = await fetch(`${origin}/api/profile`, {
        headers: { "x-test-user": "user_123" }
      });
      expect(await read.json()).toMatchObject({ profile: PROFILE });
    });
  });

  it("submits a bounded escaped run with a server-computed score", async () => {
    const store = createStore();
    store.profiles.set("user_123", { ...PROFILE, userId: "user_123" });
    const handler = createPlayerApiHandler({
      store,
      questionPackFor: goldenQuestionPack,
      getUserId: (request) => {
        const header = request.headers["x-test-user"];
        return typeof header === "string" ? header : null;
      }
    });

    await withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/api/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(REPLAY_SCORE_BODY)
      });

      expect(response.status).toBe(201);
      expect((await response.json()).verification).toBe("verified-replay-v2");
      expect(store.submittedRun).toMatchObject({
        userId: "user_123",
        classroomId: null,
        score: GOLDEN_REPLAY_SCORE,
        atlasRegionId: golden.atlasRegionId,
        rulesetRevision: golden.revision
      });
    });
  });

  it("binds a Class Play Score to the selected Classroom", async () => {
    const store = createStore();
    store.profiles.set("user_123", { ...PROFILE, userId: "user_123" });
    const handler = createPlayerApiHandler({
      store,
      questionPackFor: goldenQuestionPack,
      getUserId: () => "user_123"
    });

    await withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/api/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-echo-maze-classroom-id": "org_morning_123"
        },
        body: JSON.stringify(REPLAY_SCORE_BODY)
      });
      expect(response.status).toBe(201);
    });

    expect(store.submittedRun).toMatchObject({
      userId: "user_123",
      classroomId: "org_morning_123"
    });
  });

  for (const enforcementEnabled of [false, true]) {
    it(`B-108: refuses a score idempotency key with the reserved offline_ prefix (enforcement ${enforcementEnabled ? "on" : "off"})`, async () => {
      const store = createStore();
      store.profiles.set("user_123", { ...PROFILE, userId: "user_123" });
      const handler = createPlayerApiHandler({
        store,
        questionPackFor: goldenQuestionPack,
        enforcementEnabled,
        getRunGrant: async () => ({
          runId: REPLAY_SCORE_BODY.runId,
          seed: golden.seed,
          levelId: golden.levelId,
          labyrinthNumber: golden.labyrinthNumber
        }),
        getUserId: () => "user_123"
      });

      await withServer(handler, async (origin) => {
        for (const idempotencyKey of [
          "offline_submit_01J1MOSSWATCH",
          "OFFLINE_submit_01J1MOSSWATCH"
        ]) {
          const response = await fetch(`${origin}/api/scores`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...REPLAY_SCORE_BODY, idempotencyKey })
          });
          expect(response.status).toBe(400);
        }
        const accepted = await fetch(`${origin}/api/scores`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(REPLAY_SCORE_BODY)
        });
        expect(accepted.status).toBe(201);
      });
      expect(store.submittedRun).not.toBeNull();
    });
  }
});

describe("score route Accept gate", () => {
  const SUCCESSORS = [
    { atlasRegionId: golden.atlasRegionId, revision: "echo-hush-v2" }
  ];
  // The route replays on the row of the revision, with its Wardens. A bot plays a seed to a win.
  const spec = { id: "route", revision: "echo-hush-v2", levelId: golden.levelId, labyrinthNumber: golden.labyrinthNumber, seed: "" };
  const SUCCESSOR_BODY = (() => {
    for (let index = 0; ; index += 1) {
      if (index > 200) throw new Error("No ROUTE seed gives a win with no Challenge.");
      try {
        const seed = `ROUTE-${index}`;
        const { log } = recordGen2Golden({ ...spec, seed }, offlineReplayConfigFor(spec.levelId, spec.labyrinthNumber, spec.revision));
        // A Challenge answer has the version 1 shape; a version 2 log needs a Reviewed Question Revision, so the seed moves on.
        if (log.actions.some((action) => action.type === "answer-question")) continue;
        return { ...REPLAY_SCORE_BODY, seed, rulesetRevision: spec.revision, actionLog: { ...log, version: 2 } };
      } catch (error) {
        // Only a seed that the bot cannot win moves on; any other error is a real failure.
        if (!(error instanceof Error && /^Golden bot (lost|did not finish)/.test(error.message))) throw error;
      }
    }
  })();
  /** @param {"on" | "off" | "unknown"} state */
  async function post(state, body = SUCCESSOR_BODY) {
    const store = createStore();
    store.profiles.set("user_123", { ...PROFILE, userId: "user_123" });
    const accept = vi.fn(async () => state);
    const handler = createPlayerApiHandler({
      store,
      questionPackFor: goldenQuestionPack,
      getUserId: () => "user_123",
      revisionGate: { accept, successors: SUCCESSORS }
    });
    /** @type {{ status: number, body: Record<string, unknown> }} */
    let answer = { status: 0, body: {} };
    await withServer(handler, async (origin) => {
      const response = await fetch(`${origin}/api/scores`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      answer = { status: response.status, body: await response.json() };
    });
    return { ...answer, accept, store };
  }

  it("refuses a successor with 400 while Accept is off", async () => {
    const result = await post("off");
    expect(result.status).toBe(400);
    expect(result.body.code).toBe("ruleset-not-open");
    expect(result.store.submittedRun).toBeNull();
  });

  it("answers a retryable 503 while Accept is unknown", async () => {
    const result = await post("unknown");
    expect(result.status).toBe(503);
    expect(result.body.code).toBe("ruleset-unavailable");
    expect(result.store.submittedRun).toBeNull();
  });

  it("goes on to the normalizer when Accept is on", async () => {
    const result = await post("on");
    // The normalizer knows the successor, so the Score Entry goes on to replay.
    expect(result.status).toBe(201);
  });

  it("reads no Accept state for a generation 1 revision", async () => {
    const result = await post("off", REPLAY_SCORE_BODY);
    expect(result.status).toBe(201);
    expect(result.accept).not.toHaveBeenCalled();
  });
});
