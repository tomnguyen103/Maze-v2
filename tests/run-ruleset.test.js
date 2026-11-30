import { describe, expect, it } from "vitest";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-revisions.js";
import { DAILY_RULESET_REVISIONS } from "../server/ruleset-generation-2.js";
import {
  dailyRunRuleset,
  CLASSIC_RULESET_REVISION,
  getClassicRunRuleset,
  getQuestRunRuleset,
  normalizeKnownRunRuleset,
  normalizeRunRuleset
} from "../src/game/run-ruleset.js";

describe("Run ruleset identity", () => {
  it("maps every Atlas Region to its one fixed Trail Twist revision", () => {
    expect(
      [1, 5, 9, 13, 17].map((labyrinthNumber) =>
        getQuestRunRuleset(labyrinthNumber)
      )
    ).toEqual([
      {
        atlasRegionId: "foundation",
        revision: "echo-hush-v1",
        label: "Echo Hush"
      },
      {
        atlasRegionId: "developing",
        revision: "windways-v2",
        label: "Windways"
      },
      {
        atlasRegionId: "capable",
        revision: "echo-bridges-v1",
        label: "Echo Bridges"
      },
      {
        atlasRegionId: "advanced",
        revision: "tide-doors-v1",
        label: "Tide Doors"
      },
      {
        atlasRegionId: "mastery",
        revision: "warden-bells-v1",
        label: "Warden Bells"
      }
    ]);
  });

  it("keeps legacy data on Classic Rules in its derived Atlas Region", () => {
    expect(getClassicRunRuleset(10)).toEqual({
      atlasRegionId: "capable",
      revision: CLASSIC_RULESET_REVISION,
      label: "Classic Rules"
    });
    expect(normalizeRunRuleset(undefined, 10)).toEqual(
      getClassicRunRuleset(10)
    );
  });

  it("starts new Developing runs on windways-v2 (ADR 0053)", () => {
    expect(getQuestRunRuleset(5).revision).toBe("windways-v2");
  });

  it("keeps windways-v1 known for replay and recovery (ADR 0053)", () => {
    expect(
      normalizeRunRuleset(
        { atlasRegionId: "developing", revision: "windways-v1" },
        5
      )
    ).toEqual({
      atlasRegionId: "developing",
      revision: "windways-v1",
      label: "Windways"
    });
    expect(
      normalizeKnownRunRuleset({
        atlasRegionId: "developing",
        revision: "windways-v1"
      })?.revision
    ).toBe("windways-v1");
  });

  it("rejects a Windways revision outside its Region or not yet defined", () => {
    expect(
      normalizeRunRuleset(
        { atlasRegionId: "foundation", revision: "windways-v2" },
        1
      )
    ).toBeNull();
    expect(
      normalizeKnownRunRuleset({
        atlasRegionId: "foundation",
        revision: "windways-v3"
      })
    ).toBeNull();
  });

  it("accepts each successor on its own Labyrinth and refuses it on another", () => {
    for (const n of [1, 5, 9, 13, 17]) {
      const old = getQuestRunRuleset(n);
      const revision = /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[old.revision];
      const known = normalizeKnownRunRuleset({ atlasRegionId: old.atlasRegionId, revision });
      expect(known).toEqual({ atlasRegionId: old.atlasRegionId, revision, label: old.label });
      expect(normalizeRunRuleset({ atlasRegionId: old.atlasRegionId, revision }, n)).toEqual(known);
      const other = getQuestRunRuleset(n === 1 ? 5 : 1);
      expect(
        normalizeKnownRunRuleset({ atlasRegionId: other.atlasRegionId, revision })
      ).toBeNull();
      expect(normalizeRunRuleset({ atlasRegionId: other.atlasRegionId, revision }, n)).toBeNull();
    }
  });

  it("fits classic-v2 to every Region and refuses an unknown Region", () => {
    for (const n of [1, 5, 9, 13, 17]) {
      const { atlasRegionId } = getQuestRunRuleset(n);
      expect(normalizeKnownRunRuleset({ atlasRegionId, revision: "classic-v2" })).toEqual({
        atlasRegionId,
        revision: "classic-v2",
        label: "Classic Rules"
      });
    }
    expect(normalizeKnownRunRuleset({ atlasRegionId: "nowhere", revision: "classic-v2" })).toBeNull();
  });

  it("rejects unknown and mismatched Region revisions", () => {
    expect(
      normalizeRunRuleset(
        {
          atlasRegionId: "foundation",
          revision: "windways-v1"
        },
        1
      )
    ).toBeNull();
    expect(
      normalizeRunRuleset(
        {
          atlasRegionId: "foundation",
          revision: "unknown-v1"
        },
        1
      )
    ).toBeNull();
    expect(
      normalizeRunRuleset(
        {
          atlasRegionId: "developing",
          revision: CLASSIC_RULESET_REVISION
        },
        1
      )
    ).toBeNull();
  });
});

describe("Daily Run ruleset", () => {
  it.each(/** @type {const} */ ([1, 2]))("plays Daily version %i on the revision that the server replays", (version) => {
    for (const labyrinthNumber of [1, 12, 20]) {
      expect(dailyRunRuleset(labyrinthNumber, version)).toEqual({
        ...getClassicRunRuleset(labyrinthNumber),
        revision: DAILY_RULESET_REVISIONS[version]
      });
    }
  });
});
