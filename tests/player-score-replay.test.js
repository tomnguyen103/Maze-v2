import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createOfflineContentPack } from "../server/offline-content-pack.js";
import { databaseQuestionRevisions } from "../server/player-api.js";
import { createPlayerApiHandler } from "../server/player-route.js";
import {
  TrustedReplayContentError,
  offlineReplayConfigFor,
  verifyOfflineRunReplay
} from "../server/run-replay.js";
import { GOLDEN_QUESTION } from "../scripts/generate-golden-run-logs.mjs";

const golden = JSON.parse(
  readFileSync(
    new URL("./fixtures/golden-run-logs/echo-hush-v1-1.json", import.meta.url),
    "utf8"
  )
);
const RUN_ID = "access_01J1GOLDENHUSH";
const CLASSROOM_ID = "org_morning_123";
const expected = verifyOfflineRunReplay(golden.log, {
  seed: golden.seed,
  config: offlineReplayConfigFor(
    golden.levelId,
    golden.labyrinthNumber,
    golden.revision
  ),
  questionForRevision: (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
});

/** @param {Record<string, unknown>} [overrides] */
function replayBody(overrides = {}) {
  return {
    idempotencyKey: "run_01J1GOLDENHUSH",
    runId: RUN_ID,
    levelId: golden.levelId,
    labyrinthNumber: golden.labyrinthNumber,
    seed: golden.seed,
    atlasRegionId: golden.atlasRegionId,
    rulesetRevision: golden.revision,
    actionLog: golden.log,
    ...overrides
  };
}

const LEGACY_BODY = {
  idempotencyKey: "run_01J1MOSSWATCH",
  levelId: "trail-scout",
  labyrinthNumber: 4,
  seed: "MOSS-WATCH-11",
  wardensDefeated: 2,
  echoesCollected: 3,
  moves: 81,
  elapsedMs: 92000,
  escaped: true,
  atlasRegionId: "foundation",
  rulesetRevision: "echo-hush-v1"
};

/** @param {(revisionId: string) => unknown} [questionForRevision] */
function goldenPack(
  questionForRevision = (id) => (id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null)
) {
  return vi.fn(async () => ({ questionForRevision }));
}

function createStore() {
  return {
    /** @type {Record<string, unknown> | null} */
    submittedRun: null,
    async getProfile() {
      return { username: "Moss Runner" };
    },
    async saveProfile() {
      return {};
    },
    async getLeaderboard() {
      return { entries: [], globalMaxScore: 0 };
    },
    getClassroomRunGrant: vi.fn(
      /** @returns {Promise<{ runId: string, labyrinthNumber: number, status: string, levelId: string } | null>} */
      async () => null
    ),
    /**
     * @param {string} userId
     * @param {Record<string, unknown>} run
     * @param {string | null} [classroomId]
     */
    async submitScore(userId, run, classroomId = null) {
      this.submittedRun = { ...run, userId, classroomId };
      return { entry: { username: "Moss Runner", ...run }, duplicate: false };
    }
  };
}

/**
 * @param {Parameters<typeof createPlayerApiHandler>[0]} dependencies
 * @param {string} path
 * @param {string} method
 * @param {Record<string, unknown>} body
 * @param {Record<string, string>} [headers]
 */
async function sendJsonRequest(dependencies, path, method, body, headers = {}) {
  const handler = createPlayerApiHandler(dependencies);
  const server = createServer((request, response) => handler(request, response, undefined));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Test server did not start.");
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}${path}`, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  } finally {
    await new Promise((resolve) => server.close(() => resolve(undefined)));
  }
}

/**
 * @param {Parameters<typeof createPlayerApiHandler>[0]} dependencies
 * @param {Record<string, unknown>} body
 * @param {Record<string, string>} [headers]
 */
function postScore(dependencies, body, headers = {}) {
  return sendJsonRequest(dependencies, "/api/scores", "POST", body, headers);
}

describe("V1 PR 1 score replay (B-04)", () => {
  it("US-01.1 stores the replayed counts and score, never the client claim", async () => {
    const store = createStore();
    const result = await postScore(
      { store, getUserId: () => "user_123", questionPackFor: goldenPack() },
      replayBody({ score: 999999, wardensDefeated: 20, moves: 1 })
    );

    expect(result.status).toBe(201);
    expect(result.body.verification).toBe("verified-replay-v2");
    expect(store.submittedRun).toMatchObject({
      userId: "user_123",
      classroomId: null,
      seed: golden.seed,
      wardensDefeated: expected.wardensDefeated,
      echoesCollected: expected.echoesCollected,
      moves: expected.moves,
      elapsedMs: expected.elapsedMs,
      score: expected.score,
      atlasRegionId: "foundation",
      rulesetRevision: "echo-hush-v1"
    });
  });

  it("US-01.3 refuses a forged correct answer and stores nothing", async () => {
    const store = createStore();
    const truthSaysB = { ...GOLDEN_QUESTION, answerId: "b" };
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack((id) => (id === GOLDEN_QUESTION.id ? truthSaysB : null))
      },
      replayBody()
    );

    expect(result.status).toBe(400);
    expect(result.body.code).toBe("replay-rejected");
    expect(store.submittedRun).toBeNull();
  });

  it("US-01.3 refuses a Question Revision outside the reviewed pack", async () => {
    const store = createStore();
    const result = await postScore(
      { store, getUserId: () => "user_123", questionPackFor: goldenPack(() => null) },
      replayBody()
    );

    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({
      code: "replay-rejected",
      error: "Reviewed Question Revision is not in the receipt-bound content pack."
    });
    expect(store.submittedRun).toBeNull();
  });

  it("keeps a gap in server content retryable with status 503", async () => {
    const store = createStore();
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack(() => {
          throw new TrustedReplayContentError("Pack gap.");
        })
      },
      replayBody()
    );

    expect(result.status).toBe(503);
    expect(result.body.code).toBe("replay-content-unavailable");
    expect(store.submittedRun).toBeNull();
  });

  it("treats a guest or foreign replay owner as non-submissible", async () => {
    for (const replayOwnerId of ["guest-replay", "user_other"]) {
      const store = createStore();
      const result = await postScore(
        { store, getUserId: () => "user_123", questionPackFor: goldenPack() },
        replayBody({ replayOwnerId })
      );
      expect(result.status).toBe(403);
      expect(result.body.code).toBe("replay-owner-mismatch");
      expect(store.submittedRun).toBeNull();
    }
  });

  it("refuses no-op, post-terminal, and non-escaped replays (R-11, R-13, R-14)", async () => {
    const actions = golden.log.actions;
    const cases = [
      {
        name: "post-terminal action",
        log: {
          version: 2,
          actions: [
            ...actions,
            { type: "move", direction: "up", elapsedMs: (actions.at(-1)?.elapsedMs ?? 0) + 100 }
          ]
        }
      },
      {
        name: "blocked no-op move",
        log: {
          version: 2,
          actions: [{ type: "move", direction: "up", elapsedMs: 100 }, ...actions]
        }
      },
      {
        name: "incomplete non-escaped run",
        log: { version: 2, actions: actions.slice(0, -1) }
      }
    ];
    for (const entry of cases) {
      const store = createStore();
      const result = await postScore(
        { store, getUserId: () => "user_123", questionPackFor: goldenPack() },
        replayBody({ actionLog: entry.log })
      );
      expect(result.status, entry.name).toBe(400);
      expect(result.body.code, entry.name).toBe("replay-rejected");
      expect(store.submittedRun, entry.name).toBeNull();
    }
  });

  it("US-01.6 accepts a score body above 16 KiB up to 512 KiB while keeping profiles at 16 KiB", async () => {
    const store = createStore();
    const large = await postScore(
      { store, getUserId: () => "user_123", questionPackFor: goldenPack() },
      { ...replayBody(), padding: "x".repeat(64 * 1024) }
    );
    expect(large.status).toBe(201);

    const tooLarge = await postScore(
      { store: createStore(), getUserId: () => "user_123", questionPackFor: goldenPack() },
      { ...replayBody(), padding: "x".repeat(512 * 1024) }
    );
    expect(tooLarge.status).toBe(400);
    expect(tooLarge.body.error).toBe("Request body is too large.");

    const largeProfile = await sendJsonRequest(
      { store: createStore(), getUserId: () => "user_123" },
      "/api/profile",
      "PUT",
      {
        username: "Moss Runner",
        explorerPalette: "teal",
        playgroundPalette: "daylight",
        padding: "x".repeat(17 * 1024)
      }
    );
    expect(largeProfile.status).toBe(400);
    expect(largeProfile.body.error).toBe("Request body is too large.");
  });

  it("labels duplicate replays as existing-entry instead of verified-replay-v2", async () => {
    const store = createStore();
    store.submitScore = async (userId, run, classroomId = null) => {
      store.submittedRun = { ...run, userId, classroomId };
      return { entry: { username: "Moss Runner", ...run }, duplicate: true };
    };
    const recordAudit = vi.fn(async () => {});
    const result = await postScore(
      { store, getUserId: () => "user_123", recordAudit, questionPackFor: goldenPack() },
      replayBody()
    );

    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ duplicate: true, verification: "existing-entry" });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        after: expect.objectContaining({ duplicate: true, verification: "existing-entry" })
      })
    );
  });

  it("skips database revisions past SMALLINT bounds and resolves them to 400 replay-rejected", async () => {
    const overSmallint = `database:q1:v32768`;
    const maxSmallint = `database:q1:v32767`;
    expect(
      databaseQuestionRevisions({
        actions: [
          { type: "answer-question", questionRevisionId: overSmallint, optionId: "a", elapsedMs: 10 },
          { type: "answer-question", questionRevisionId: maxSmallint, optionId: "a", elapsedMs: 20 }
        ]
      })
    ).toEqual([{ questionId: "q1", version: 32_767 }]);

    /** @param {string} questionRevisionId */
    const withRevision = (questionRevisionId) => ({
      version: 2,
      actions: /** @type {Record<string, unknown>[]} */ (golden.log.actions).map(
        (action) =>
          "questionRevisionId" in action ? { ...action, questionRevisionId } : action
      )
    });

    const result = await postScore(
      { store: createStore(), getUserId: () => "user_123" },
      replayBody({ actionLog: withRevision(overSmallint) })
    );
    expect(result.status).toBe(400);
    expect(result.body.code).toBe("replay-rejected");
  });

  it("scopes question packs to the submitted levelId and difficultyBand", async () => {
    const scoped = createOfflineContentPack("score-replay", [], {
      levelId: "maze-master",
      difficultyBand: "foundation"
    });
    expect(scoped.questionForRevision("bright-foundation-0")).toBeNull();
    expect(scoped.questionForRevision("capstone-bright-start-foundation")).toBeNull();
    expect(scoped.questionForRevision("master-foundation-0")).not.toBeNull();

    const masterLog = {
      version: 2,
      actions: /** @type {Record<string, unknown>[]} */ (golden.log.actions).map(
        (action) =>
          "questionRevisionId" in action
            ? { ...action, questionRevisionId: "bright-foundation-0" }
            : action
      )
    };
    const result = await postScore(
      { store: createStore(), getUserId: () => "user_123" },
      replayBody({ levelId: "maze-master", labyrinthNumber: 1, actionLog: masterLog })
    );
    expect(result.status).toBe(400);
    expect(result.body.code).toBe("replay-rejected");
  });
});

describe("V1 PR 1 Personal Run Grant enforcement (B-31)", () => {
  const grant = {
    runId: RUN_ID,
    seed: golden.seed,
    levelId: golden.levelId,
    labyrinthNumber: golden.labyrinthNumber,
    grantSource: "free"
  };

  it("refuses a replay with no Personal Run Grant when enforcement is on", async () => {
    const store = createStore();
    const getRunGrant = vi.fn(async () => null);
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack(),
        enforcementEnabled: true,
        getRunGrant
      },
      replayBody()
    );

    expect(result.status).toBe(403);
    expect(result.body.code).toBe("run-grant-missing");
    expect(getRunGrant).toHaveBeenCalledWith("user_123", RUN_ID);
    expect(store.submittedRun).toBeNull();
  });

  it("refuses a grant that names another seed or Labyrinth", async () => {
    for (const mismatch of [{ seed: "OTHER-SEED-1" }, { labyrinthNumber: 2 }, { levelId: "maze-master" }]) {
      const store = createStore();
      const result = await postScore(
        {
          store,
          getUserId: () => "user_123",
          questionPackFor: goldenPack(),
          enforcementEnabled: true,
          getRunGrant: async () => ({ ...grant, ...mismatch })
        },
        replayBody()
      );
      expect(result.status).toBe(403);
      expect(result.body.code).toBe("run-grant-missing");
      expect(store.submittedRun).toBeNull();
    }
  });

  it("refuses legacy score submissions without actionLog with 400 client-outdated (V1 PR 3)", async () => {
    for (const enforcementEnabled of [false, true]) {
      const store = createStore();
      const getRunGrant = vi.fn(async () => grant);
      const result = await postScore(
        {
          store,
          getUserId: () => "user_123",
          enforcementEnabled,
          getRunGrant
        },
        LEGACY_BODY
      );

      expect(result.status).toBe(400);
      expect(result.body.code).toBe("client-outdated");
      expect(result.body.error).toMatch(/reload/i);
      expect(store.submittedRun).toBeNull();
      expect(getRunGrant).not.toHaveBeenCalled();
    }
  });

  it("stores a replay that matches its Personal Run Grant", async () => {
    const store = createStore();
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack(),
        enforcementEnabled: true,
        getRunGrant: async () => grant
      },
      replayBody()
    );

    expect(result.status).toBe(201);
    expect(store.submittedRun).toMatchObject({ score: expected.score, classroomId: null });
  });

  it("asks for no grant when enforcement is off", async () => {
    const store = createStore();
    const getRunGrant = vi.fn(async () => null);
    const result = await postScore(
      { store, getUserId: () => "user_123", questionPackFor: goldenPack(), getRunGrant },
      replayBody()
    );

    expect(result.status).toBe(201);
    expect(getRunGrant).not.toHaveBeenCalled();
  });
});

describe("V1b Classroom Run Grant enforcement (US-01.5)", () => {
  it("refuses an ungranted Class Play Run and reads the grant in the Classroom", async () => {
    const store = createStore();
    const getRunGrant = vi.fn(async () => null);
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack(),
        enforcementEnabled: true,
        getRunGrant
      },
      replayBody(),
      { "x-echo-maze-classroom-id": CLASSROOM_ID }
    );

    expect(result.status).toBe(403);
    expect(result.body.code).toBe("run-grant-missing");
    expect(store.getClassroomRunGrant).toHaveBeenCalledWith(
      "user_123",
      CLASSROOM_ID,
      RUN_ID
    );
    expect(getRunGrant).not.toHaveBeenCalled();
    expect(store.submittedRun).toBeNull();
  });

  it("refuses a Classroom Run Grant for another Labyrinth, another Level, or a defeated Run", async () => {
    const baseGrant = {
      runId: RUN_ID,
      labyrinthNumber: golden.labyrinthNumber,
      status: "escaped",
      levelId: golden.levelId
    };
    for (const override of [
      { labyrinthNumber: 3 },
      { levelId: "maze-master" },
      { status: "defeated" }
    ]) {
      const store = createStore();
      store.getClassroomRunGrant.mockResolvedValue({ ...baseGrant, ...override });
      const result = await postScore(
        {
          store,
          getUserId: () => "user_123",
          questionPackFor: goldenPack(),
          enforcementEnabled: true
        },
        replayBody(),
        { "x-echo-maze-classroom-id": CLASSROOM_ID }
      );

      expect(result.status).toBe(403);
      expect(result.body.code).toBe("run-grant-missing");
      expect(store.submittedRun).toBeNull();
    }
  });

  it("stores a granted Class Play replay under its Classroom", async () => {
    const store = createStore();
    store.getClassroomRunGrant.mockResolvedValue({
      runId: RUN_ID,
      labyrinthNumber: golden.labyrinthNumber,
      status: "issued",
      levelId: golden.levelId
    });
    const result = await postScore(
      {
        store,
        getUserId: () => "user_123",
        questionPackFor: goldenPack(),
        enforcementEnabled: true
      },
      replayBody(),
      { "x-echo-maze-classroom-id": CLASSROOM_ID }
    );

    expect(result.status).toBe(201);
    expect(store.submittedRun).toMatchObject({
      classroomId: CLASSROOM_ID,
      score: expected.score
    });
  });

  it("verifies golden Classic and Quest RunActionLogV2 replays end-to-end with Daily/Offline isolation (V1 PR 3)", async () => {
    const classic = JSON.parse(
      readFileSync(
        new URL("./fixtures/golden-run-logs/classic-v1-1.json", import.meta.url),
        "utf8"
      )
    );
    const classicV2Log = {
      version: 2,
      actions: classic.log.actions.map((/** @type {Record<string, unknown>} */ action) =>
        action.type === "answer-question"
          ? {
              type: "answer-question",
              questionRevisionId: GOLDEN_QUESTION.id,
              optionId: action.answerId,
              elapsedMs: action.elapsedMs
            }
          : action
      )
    };
    const cases = [
      { ...classic, log: classicV2Log },
      ...[
        "echo-bridges-v1-1.json",
        "echo-hush-v1-1.json",
        "tide-doors-v1-1.json",
        "warden-bells-v1-1.json",
        "windways-v2-1.json"
      ].map((name) =>
        JSON.parse(
          readFileSync(
            new URL(`./fixtures/golden-run-logs/${name}`, import.meta.url),
            "utf8"
          )
        )
      )
    ];

    for (const entry of cases) {
      const expectedReplay = verifyOfflineRunReplay(entry.log, {
        seed: entry.seed,
        config: offlineReplayConfigFor(
          entry.levelId,
          entry.labyrinthNumber,
          entry.revision
        ),
        questionForRevision: (id) =>
          id === GOLDEN_QUESTION.id ? GOLDEN_QUESTION : null
      });
      const submitVerifiedDaily = vi.fn();
      const submitOfflineRun = vi.fn();
      const store = {
        ...createStore(),
        submitVerifiedDaily,
        submitOfflineRun
      };
      const result = await postScore(
        {
          store,
          getUserId: () => "user_123",
          questionPackFor: goldenPack()
        },
        {
          idempotencyKey: `run_${entry.name.replace(/[^a-z0-9]/gi, "_")}`,
          runId: `access_${entry.name.replace(/[^a-z0-9]/gi, "_")}`,
          levelId: entry.levelId,
          labyrinthNumber: entry.labyrinthNumber,
          seed: entry.seed,
          atlasRegionId: entry.atlasRegionId,
          rulesetRevision: entry.revision,
          actionLog: entry.log
        }
      );

      expect(result.status, entry.name).toBe(201);
      expect(result.body.verification, entry.name).toBe("verified-replay-v2");
      expect(store.submittedRun, entry.name).toMatchObject({
        score: expectedReplay.score,
        moves: expectedReplay.moves,
        wardensDefeated: expectedReplay.wardensDefeated,
        echoesCollected: expectedReplay.echoesCollected
      });
      expect(submitVerifiedDaily, entry.name).not.toHaveBeenCalled();
      expect(submitOfflineRun, entry.name).not.toHaveBeenCalled();
    }
  });
});
