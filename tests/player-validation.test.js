import {
  ClientOutdatedError,
  computeRunScore,
  validateProfileInput,
  validateScoreInput,
  validateScoreSubmission
} from "../server/player-validation.js";
import { describe, expect, it } from "vitest";

describe("player validation", () => {
  it("normalizes a valid profile", () => {
    expect(
      validateProfileInput({
        username: "  Moss   Runner  ",
        explorerPalette: "sunset",
        playgroundPalette: "twilight"
      })
    ).toEqual({
      username: "Moss Runner",
      usernameKey: "moss runner",
      explorerPalette: "sunset",
      playgroundPalette: "twilight"
    });
  });

  it.each([
    ["ab", "Username"],
    ["Moss<script>", "Username"],
    ["Moss Runner", "Explorer color", "unknown", "twilight"],
    ["Moss Runner", "Playground color", "sunset", "unknown"]
  ])(
    "rejects an invalid profile value",
    (username, message, explorerPalette = "sunset", playgroundPalette = "twilight") => {
      expect(() =>
        validateProfileInput({
          username,
          explorerPalette,
          playgroundPalette
        })
      ).toThrow(message);
    }
  );

  it("validates an escaped run and computes score on the server", () => {
    const run = validateScoreInput({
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
      rulesetRevision: "echo-hush-v1",
      score: 999999
    });

    expect(run).toEqual({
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
      rulesetRevision: "echo-hush-v1",
      score: 850
    });
  });

  it("rejects unfinished and out-of-bounds runs", () => {
    const base = {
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

    expect(() => validateScoreInput({ ...base, escaped: false })).toThrow(
      "Only escaped runs"
    );
    expect(() =>
      validateScoreInput({ ...base, labyrinthNumber: 21 })
    ).toThrow("Labyrinth");
    expect(() => validateScoreInput({ ...base, moves: 0 })).toThrow("Moves");
    expect(() =>
      validateScoreInput({ ...base, echoesCollected: 20 })
    ).toThrow("Echo count");
    expect(() =>
      validateScoreInput({ ...base, wardensDefeated: 20 })
    ).toThrow("Warden count");
    expect(() =>
      validateScoreInput({ ...base, rulesetRevision: "unknown-v1" })
    ).toThrow("ruleset");
    expect(() =>
      validateScoreInput({
        ...base,
        atlasRegionId: "developing",
        rulesetRevision: "windways-v1"
      })
    ).toThrow("do not match");
  });

  it("maps legacy score submissions to Classic Rules", () => {
    expect(
      validateScoreInput({
        idempotencyKey: "run_01J1MOSSWATCH",
        levelId: "trail-scout",
        labyrinthNumber: 5,
        seed: "MOSS-WATCH-11",
        wardensDefeated: 2,
        echoesCollected: 4,
        moves: 81,
        elapsedMs: 92000,
        escaped: true
      })
    ).toMatchObject({
      atlasRegionId: "developing",
      rulesetRevision: "classic-v1"
    });
  });

  it("uses the documented score formula", () => {
    expect(
      computeRunScore({
        wardensDefeated: 2,
        echoesCollected: 3,
        escaped: true
      })
    ).toBe(850);
  });

  it("US-01.2 caps legacy elapsed time at exactly 4 hours", () => {
    const base = {
      idempotencyKey: "run_01J1MOSSWATCH",
      levelId: "trail-scout",
      labyrinthNumber: 4,
      seed: "MOSS-WATCH-11",
      wardensDefeated: 2,
      echoesCollected: 3,
      moves: 81,
      escaped: true,
      atlasRegionId: "foundation",
      rulesetRevision: "echo-hush-v1"
    };

    expect(
      validateScoreInput({ ...base, elapsedMs: 14_400_000 }).elapsedMs
    ).toBe(14_400_000);
    expect(() =>
      validateScoreInput({ ...base, elapsedMs: 14_400_001 })
    ).toThrow("Elapsed time must be a whole number from 0 to 14400000.");
  });

  it("US-01.1 reads the Run Action Log shape without trusting client counts", () => {
    const actionLog = { version: 2, actions: [] };
    expect(
      validateScoreSubmission({
        idempotencyKey: "run_01J1MOSSWATCH",
        runId: "access_01J1MOSSWATCH",
        levelId: "bright-start",
        labyrinthNumber: 1,
        seed: "GOLDEN-ECHO-HUSH-V1-1",
        atlasRegionId: "foundation",
        rulesetRevision: "echo-hush-v1",
        score: 999999,
        wardensDefeated: 20,
        actionLog
      })
    ).toEqual({
      kind: "replay",
      idempotencyKey: "run_01J1MOSSWATCH",
      runId: "access_01J1MOSSWATCH",
      levelId: "bright-start",
      labyrinthNumber: 1,
      seed: "GOLDEN-ECHO-HUSH-V1-1",
      atlasRegionId: "foundation",
      rulesetRevision: "echo-hush-v1",
      replayOwnerId: null,
      actionLog
    });
    expect(() =>
      validateScoreSubmission({
        idempotencyKey: "run_01J1MOSSWATCH",
        runId: "bad id",
        levelId: "bright-start",
        labyrinthNumber: 1,
        seed: "GOLDEN-ECHO-HUSH-V1-1",
        actionLog
      })
    ).toThrow("Run id is not valid.");
  });

  it("refuses legacy score bodies lacking actionLog with ClientOutdatedError (V1 PR 3)", () => {
    expect(() =>
      validateScoreSubmission({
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
      })
    ).toThrow(ClientOutdatedError);
  });
});
