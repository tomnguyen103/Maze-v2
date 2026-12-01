import { createServer } from "node:http";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import {
  createDailyHandler,
  readJsonBody
} from "../server/daily-route.js";
import * as runReplay from "../server/run-replay.js";
import { dailyRulesetRevision } from "../server/ruleset-generation-2.js";
import { recordGen2Golden } from "../scripts/generate-gen2-golden.mjs";
import { createDailyContract, getDailyQuestion } from "../src/game/daily-labyrinth.js";
import { getClassicRunRuleset } from "../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import {
  DAILY_REPLAY_FIXTURE,
  DAILY_REPLAY_RESULT,
  dailyWinningLog
} from "./helpers/daily-replay-fixture.js";

vi.mock("../server/run-replay.js", async (importOriginal) => {
  const actual = /** @type {typeof import("../server/run-replay.js")} */ (
    await importOriginal()
  );
  return { ...actual, verifyRunReplay: vi.fn(actual.verifyRunReplay) };
});

const NOW = new Date("2026-07-26T12:00:00.000Z");
const IDEMPOTENCY_KEY = "daily_01J1MOSSWATCH";

function submission(overrides = {}) {
  return {
    idempotencyKey: IDEMPOTENCY_KEY,
    contract: DAILY_REPLAY_FIXTURE,
    actionLog: dailyWinningLog(),
    claimed: {
      status: DAILY_REPLAY_RESULT.status,
      score: DAILY_REPLAY_RESULT.score,
      wardensDefeated: DAILY_REPLAY_RESULT.wardensDefeated,
      echoesCollected: DAILY_REPLAY_RESULT.echoesCollected,
      moves: DAILY_REPLAY_RESULT.moves,
      elapsedMs: DAILY_REPLAY_RESULT.elapsedMs
    },
    ...overrides
  };
}

function createStore() {
  return {
    /** @type {Record<string, unknown> | null} */
    submitted: null,
    /** @type {{ duplicate: boolean, improved: boolean, bestResult: "created" | "improved" | "unchanged", entry: Record<string, unknown> } | null} */
    stored: null,
    async findSubmission() {
      return this.stored;
    },
    async getLeaderboard() {
      return [
        {
          rank: 1,
          username: "Moss Runner",
          score: 900,
          moves: 76,
          playerId: "user_private",
          email: "private@example.test"
        }
      ];
    },
    /** @param {string} userId @param {Record<string, unknown>} entry */
    async submitVerifiedEntry(userId, entry) {
      this.submitted = { userId, ...entry };
      return {
        duplicate: false,
        improved: true,
        bestResult: /** @type {const} */ ("created"),
        entry: {
          username: "Moss Runner",
          score: 900,
          moves: 76,
          playerId: "user_private"
        }
      };
    }
  };
}

/**
 * @param {ReturnType<typeof createDailyHandler>} handler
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

function handler(store = createStore(), extra = {}) {
  return createDailyHandler({
    now: () => NOW,
    ...extra,
    store,
    getUserId: (request) => {
      const value = request.headers["x-test-user"];
      return typeof value === "string" ? value : null;
    },
    getProfile: async (userId) =>
      userId === "user_123" ? { username: "Moss Runner" } : null
  });
}

describe("Verified Daily API", () => {
  it("decodes UTF-8 only after all request chunks are assembled", async () => {
    const payload = Buffer.from(JSON.stringify({ note: "split 🧭 marker" }));
    const markerIndex = payload.indexOf(Buffer.from("🧭"));
    expect(markerIndex).toBeGreaterThan(0);
    const request =
      /** @type {import("node:http").IncomingMessage} */ (
        /** @type {unknown} */ (
          Object.assign(
            Readable.from([
              payload.subarray(0, markerIndex + 1),
              payload.subarray(markerIndex + 1)
            ]),
            { headers: {} }
          )
        )
      );

    await expect(readJsonBody(request)).resolves.toEqual({
      note: "split 🧭 marker"
    });
  });

  it("returns the current public Top-10 without private identity data", async () => {
    await withServer(handler(), async (origin) => {
      const response = await fetch(`${origin}/api/daily/leaderboard`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        date: "2026-07-26",
        contractVersion: 1,
        verification: "verified-replay-v1",
        entries: [
          {
            rank: 1,
            username: "Moss Runner",
            score: 900,
            moves: 76
          }
        ]
      });
    });
  });

  it("replays and persists only the server-derived escaped result", async () => {
    const store = createStore();
    const recordAudit = vi.fn();
    const dailyHandler = createDailyHandler({
      store,
      now: () => NOW,
      getUserId: () => "user_123",
      getProfile: async () => ({ username: "Moss Runner" }),
      recordAudit
    });

    await withServer(dailyHandler, async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(submission())
      });

      expect(response.status).toBe(201);
      expect(await response.json()).toEqual({
        date: "2026-07-26",
        verification: "verified-replay-v1",
        duplicate: false,
        improved: true,
        bestResult: "created",
        entry: {
          username: "Moss Runner",
          score: 900,
          moves: 76
        }
      });
    });

    expect(store.submitted).toEqual({
      userId: "user_123",
      idempotencyKey: IDEMPOTENCY_KEY,
      date: "2026-07-26",
      dailyVersion: 1,
      username: "Moss Runner",
      score: 900,
      wardensDefeated: 2,
      echoesCollected: 4,
      moves: 76,
      elapsedMs: 7600
    });
    expect(recordAudit).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        actorId: "user_123",
        action: "daily.score.submit"
      })
    );
  });

  it("returns 200 for a stable duplicate whose original result was created", async () => {
    const store = createStore();
    store.submitVerifiedEntry = async () => ({
      duplicate: true,
      improved: false,
      bestResult: /** @type {const} */ ("created"),
      entry: {
        username: "Moss Runner",
        score: 900,
        moves: 76,
        playerId: "user_private"
      }
    });

    await withServer(handler(store), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        duplicate: true,
        improved: false,
        bestResult: "created"
      });
    });
  });

  it("returns 200 with bestResult unchanged for a later escape (N-08)", async () => {
    const store = createStore();
    Reflect.set(store, "submitVerifiedEntry", async () => ({
      duplicate: false,
      improved: false,
      bestResult: "unchanged",
      entry: { username: "Moss Runner", score: 800, moves: 80 }
    }));

    await withServer(handler(store), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        improved: false,
        bestResult: "unchanged",
        entry: { score: 800, moves: 80 }
      });
    });
  });

  it("answers a retried idempotency key from the store without a replay (B-111)", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    vi.mocked(runReplay.verifyRunReplay).mockClear();

    await withServer(handler(store), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        duplicate: true,
        bestResult: "created",
        entry: { score: 900, moves: 76 }
      });
    });
    expect(runReplay.verifyRunReplay).not.toHaveBeenCalled();
    expect(store.submitted).toBeNull();
  });

  it("replays a stored key whose Constellation contribution is missing", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    const submit = vi.spyOn(store, "submitVerifiedEntry");
    const constellation = {
      recordContribution: vi.fn(async () => ({ contributed: true })),
      readOwnContributions: vi.fn(async () => [])
    };
    vi.mocked(runReplay.verifyRunReplay).mockClear();

    await withServer(handler(store, { constellation }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
    });
    expect(runReplay.verifyRunReplay).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(constellation.recordContribution).toHaveBeenCalledTimes(1);
  });

  it("skips the replay for a stored key whose contribution exists", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    const constellation = {
      recordContribution: vi.fn(async () => ({ contributed: false })),
      readOwnContributions: vi.fn(async () => [
        { dailyDate: "2026-07-26", contributedAt: "2026-07-26T10:00:00.000Z" }
      ])
    };
    vi.mocked(runReplay.verifyRunReplay).mockClear();

    await withServer(handler(store, { constellation }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
    });
    expect(runReplay.verifyRunReplay).not.toHaveBeenCalled();
    expect(constellation.recordContribution).not.toHaveBeenCalled();
  });

  it("treats a failed contribution lookup as present and skips the replay", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    const constellation = {
      recordContribution: vi.fn(async () => ({ contributed: false })),
      readOwnContributions: vi.fn(async () => {
        throw new Error("lookup down");
      })
    };
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(runReplay.verifyRunReplay).mockClear();

    await withServer(handler(store, { constellation }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
    });
    logged.mockRestore();
    expect(runReplay.verifyRunReplay).not.toHaveBeenCalled();
    expect(constellation.recordContribution).not.toHaveBeenCalled();
  });

  it("keeps the stored answer when a heal replay fails", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    const submit = vi.spyOn(store, "submitVerifiedEntry");
    const constellation = {
      recordContribution: vi.fn(async () => ({ contributed: true })),
      readOwnContributions: vi.fn(async () => [])
    };
    vi.mocked(runReplay.verifyRunReplay).mockClear();
    vi.mocked(runReplay.verifyRunReplay).mockImplementationOnce(
      () =>
        /** @type {ReturnType<typeof runReplay.verifyRunReplay>} */ (
          /** @type {unknown} */ ({ status: "lost" })
        )
    );

    await withServer(handler(store, { constellation }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        duplicate: true,
        entry: { score: 900, moves: 76 }
      });
    });
    expect(runReplay.verifyRunReplay).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(constellation.recordContribution).not.toHaveBeenCalled();
  });

  it("keeps the stored answer when a heal replay throws", async () => {
    const store = createStore();
    store.stored = {
      duplicate: true,
      improved: false,
      bestResult: "created",
      entry: { username: "Moss Runner", score: 900, moves: 76 }
    };
    const submit = vi.spyOn(store, "submitVerifiedEntry");
    const constellation = {
      recordContribution: vi.fn(async () => ({ contributed: true })),
      readOwnContributions: vi.fn(async () => [])
    };
    vi.mocked(runReplay.verifyRunReplay).mockClear();
    vi.mocked(runReplay.verifyRunReplay).mockImplementationOnce(() => {
      throw new runReplay.ReplayInputError("Action after the Run ended.");
    });

    await withServer(handler(store, { constellation }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(submission())
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        duplicate: true,
        entry: { score: 900, moves: 76 }
      });
    });
    expect(runReplay.verifyRunReplay).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
    expect(constellation.recordContribution).not.toHaveBeenCalled();
  });

  it("meters the Verified Daily Board read (B-112)", async () => {
    const rateLimit = vi.fn(async () => ({
      allowed: false,
      degraded: false,
      limit: 60,
      remaining: 0,
      retryAfterSeconds: 7
    }));
    const store = createStore();
    const getLeaderboard = vi.spyOn(store, "getLeaderboard");
    await withServer(handler(store, { rateLimit }), async (origin) => {
      const response = await fetch(`${origin}/api/daily/leaderboard`);
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("7");
    });
    expect(rateLimit).toHaveBeenCalledWith(
      "leaderboard.read",
      expect.anything(),
      null
    );
    expect(getLeaderboard).not.toHaveBeenCalled();
  });

  it("refuses a contract of another UTC date with 400 (B-113)", async () => {
    const store = createStore();
    await withServer(handler(store), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(
          submission({
            contract: {
              ...DAILY_REPLAY_FIXTURE,
              date: "2026-07-27",
              seed: "DAILY-20260727"
            }
          })
        )
      });
      expect(response.status).toBe(400);
    });
    expect(store.submitted).toBeNull();
  });

  it("keeps reads public but requires identity and a Player Profile for writes", async () => {
    await withServer(handler(), async (origin) => {
      const guest = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(submission())
      });
      expect(guest.status).toBe(401);

      const noProfile = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_without_profile"
        },
        body: JSON.stringify(submission())
      });
      expect(noProfile.status).toBe(409);
    });
  });

  it.each([
    [
      "altered seed",
      () =>
        submission({
          contract: { ...DAILY_REPLAY_FIXTURE, seed: "DAILY-FORGED" }
        }),
      409
    ],
    [
      "altered Quest Level",
      () =>
        submission({
          contract: { ...DAILY_REPLAY_FIXTURE, levelId: "maze-master" }
        }),
      409
    ],
    [
      "altered Labyrinth Number",
      () =>
        submission({
          contract: { ...DAILY_REPLAY_FIXTURE, labyrinthNumber: 6 }
        }),
      409
    ],
    [
      "expired date",
      () =>
        submission({
          contract: {
            ...DAILY_REPLAY_FIXTURE,
            date: "2026-07-25",
            seed: "DAILY-20260725"
          }
        }),
      400
    ],
    [
      "altered score claim",
      () =>
        submission({
          claimed: {
            ...submission().claimed,
            score: DAILY_REPLAY_RESULT.score + 100
          }
        }),
      400
    ],
    [
      "altered terminal claim",
      () =>
        submission({
          claimed: { ...submission().claimed, status: "lost" }
        }),
      400
    ],
    [
      "altered elapsed time claim",
      () =>
        submission({
          claimed: {
            ...submission().claimed,
            elapsedMs: DAILY_REPLAY_RESULT.elapsedMs + 1
          }
        }),
      400
    ],
    [
      "altered Moves claim",
      () =>
        submission({
          claimed: {
            ...submission().claimed,
            moves: DAILY_REPLAY_RESULT.moves + 1
          }
        }),
      400
    ],
    [
      "altered Warden count claim",
      () =>
        submission({
          claimed: {
            ...submission().claimed,
            wardensDefeated: DAILY_REPLAY_RESULT.wardensDefeated - 1
          }
        }),
      400
    ],
    [
      "altered Echo count claim",
      () =>
        submission({
          claimed: {
            ...submission().claimed,
            echoesCollected: DAILY_REPLAY_RESULT.echoesCollected - 1
          }
        }),
      400
    ],
    [
      "forged encounter answer",
      () => {
        let replaced = false;
        const actionLog = dailyWinningLog();
        return submission({
          actionLog: {
            ...actionLog,
            actions: actionLog.actions.map((action) => {
              if (!replaced && action.type === "answer-question") {
                replaced = true;
                return { ...action, answerId: "forged-choice" };
              }
              return action;
            })
          }
        });
      },
      400
    ],
    [
      "incomplete replay",
      () =>
        submission({
          actionLog: {
            version: 1,
            actions: dailyWinningLog().actions.slice(0, -1)
          }
        }),
      400
    ]
  ])("rejects %s", async (_name, body, status) => {
    const store = createStore();
    await withServer(handler(store), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify(body())
      });
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({
        error: expect.any(String)
      });
    });
    expect(store.submitted).toBeNull();
  });

  it("rejects an oversized body before replay", async () => {
    await withServer(handler(), async (origin) => {
      const response = await fetch(`${origin}/api/daily/scores`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-test-user": "user_123"
        },
        body: JSON.stringify({
          ...submission(),
          padding: "x".repeat(70 * 1024)
        })
      });
      expect(response.status).toBe(413);
    });
  });
});

describe("Verified Daily API on generation 2", () => {
  const reached = {
    config: { from: "2026-07-01", offerOff: false, dailyFrom: "2026-07-26" },
    gate: { accept: vi.fn(async () => /** @type {string} */ ("off")) }
  };

  /** @param {string} state */
  function gen2(state) {
    return {
      ...reached,
      gate: { accept: vi.fn(async () => state) }
    };
  }

  it.each(["off", "unknown"])(
    "answers a retryable 503 for a version 2 submit when Accept is %s, and stores nothing",
    async (state) => {
      const store = createStore();
      const rulesetGeneration2 = gen2(state);
      await withServer(
        handler(store, { rulesetGeneration2 }),
        async (origin) => {
          const response = await fetch(`${origin}/api/daily/scores`, {
            method: "POST",
            headers: { "content-type": "application/json", "x-test-user": "user_123" },
            body: JSON.stringify(submission())
          });
          expect(response.status).toBe(503);
          expect(response.headers.get("retry-after")).toBe("30");
        }
      );
      expect(store.submitted).toBeNull();
    }
  );

  it("accepts a version 2 submit when Accept is on and replays a real generation 2 log on classic-v2", async () => {
    // The Daily seed follows the date, so the test takes the first day from the Accept date
    // whose Run the Wardenless golden bot wins on the route config.
    let win = null;
    for (let offset = 0; win === null; offset += 1) {
      const date = new Date(Date.UTC(2026, 6, 26 + offset)).toISOString().slice(0, 10);
      const contract = createDailyContract(date, 2);
      const config = {
        ...getLabyrinthConfig(contract.levelId, contract.labyrinthNumber),
        ruleset: { ...getClassicRunRuleset(contract.labyrinthNumber), revision: dailyRulesetRevision(2) }
      };
      try {
        const { log } = recordGen2Golden(
          { id: "daily", revision: "classic-v2", levelId: contract.levelId, labyrinthNumber: contract.labyrinthNumber, seed: contract.seed },
          /** @type {any} */ (config)
        );
        win = { date, contract, config, actionLog: log };
      } catch (error) {
        // Only a Run that the bot cannot win moves on to the next day.
        if (!(error instanceof Error && /^Golden bot (lost|did not finish)/.test(error.message)) || offset > 60) throw error;
      }
    }
    const result = await runReplay.verifyRunReplay(/** @type {any} */ (win.actionLog), {
      seed: win.contract.seed,
      config: /** @type {any} */ (win.config),
      questionFor: (index) => getDailyQuestion(win.contract, index)
    });
    expect(result.status).toBe("won");
    const store = createStore();
    const replay = vi.mocked(runReplay.verifyRunReplay);
    replay.mockClear();
    await withServer(
      handler(store, { rulesetGeneration2: gen2("on"), now: () => new Date(`${win.date}T12:00:00.000Z`) }),
      async (origin) => {
        const response = await fetch(`${origin}/api/daily/scores`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-test-user": "user_123" },
          body: JSON.stringify(
            submission({
              contract: win.contract,
              actionLog: win.actionLog,
              claimed: {
                status: result.status,
                score: result.score,
                wardensDefeated: result.wardensDefeated,
                echoesCollected: result.echoesCollected,
                moves: result.moves,
                elapsedMs: result.elapsedMs
              }
            })
          )
        });
        expect(response.status).toBe(201);
      }
    );
    expect(/** @type {any} */ (replay.mock.calls[0][1]).config.ruleset.revision).toBe("classic-v2");
    expect(store.submitted).toMatchObject({ dailyVersion: 2, score: result.score, moves: result.moves });
  });

  it.each(["off", "unknown"])(
    "answers an empty version 2 board when Accept is %s",
    async (state) => {
      await withServer(
        handler(createStore(), { rulesetGeneration2: gen2(state) }),
        async (origin) => {
          const response = await fetch(`${origin}/api/daily/leaderboard`);
          expect(response.status).toBe(200);
          expect(await response.json()).toEqual({
            date: "2026-07-26",
            contractVersion: 2,
            verification: "verified-replay-v1",
            entries: []
          });
        }
      );
    }
  );

  it("serves the version 2 board once Accept is on, read for version 2 only", async () => {
    const store = createStore();
    const getLeaderboard = vi.spyOn(store, "getLeaderboard");
    await withServer(
      handler(store, { rulesetGeneration2: gen2("on") }),
      async (origin) => {
        const body = await (await fetch(`${origin}/api/daily/leaderboard`)).json();
        expect(body.contractVersion).toBe(2);
        expect(body.entries).toHaveLength(1);
      }
    );
    expect(getLeaderboard).toHaveBeenCalledWith("2026-07-26", 10, 2);
  });

  it("never calls the gate while the variables are unset", async () => {
    const rulesetGeneration2 = {
      config: { from: null, offerOff: false, dailyFrom: null },
      gate: { accept: vi.fn(async () => "on") }
    };
    await withServer(
      handler(createStore(), { rulesetGeneration2 }),
      async (origin) => {
        const response = await fetch(`${origin}/api/daily/leaderboard`);
        expect((await response.json()).contractVersion).toBe(1);
      }
    );
    expect(rulesetGeneration2.gate.accept).not.toHaveBeenCalled();
  });
});
